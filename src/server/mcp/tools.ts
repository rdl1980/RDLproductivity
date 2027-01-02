import "server-only";

import type { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";

import { BOARD_COLORS, DEFAULT_BOARD_COLOR } from "@/lib/board-colors";
import { LABEL_COLORS } from "@/lib/label-colors";
import { RECURRENCE_RULES } from "@/lib/recurrence";
import { restoreBoard, restoreList } from "@/server/actions/archive";
import { createBoard, updateBoard } from "@/server/actions/boards";
import {
  copyCard,
  moveCardToList,
  restoreCard,
  updateCardDetails,
} from "@/server/actions/card-details";
import { archiveCards, createCard, moveCard, updateCard } from "@/server/actions/cards";
import {
  refreshKdpSuggestions,
  setKdpBookLink,
  setKdpBookVolume,
} from "@/server/actions/kdp-books";
import {
  deleteKdpSeries,
  deleteKdpSeriesBook,
  importKdpSeries,
  saveKdpSeries,
  saveKdpSeriesBook,
} from "@/server/actions/kdp-series";
import { importFolderBooks, setFolderBookOverride } from "@/server/actions/kdp-unpublished";
import { getFolderBooks } from "@/server/queries/kdp-unpublished";
import { getSeriesCatalog } from "@/server/queries/kdp-series";
import {
  createChecklist,
  createChecklistItem,
  deleteChecklist,
  deleteChecklistItem,
  renameChecklist,
  updateChecklistItem,
} from "@/server/actions/checklists";
import { createLabel, deleteLabel, setCardLabel, updateLabel } from "@/server/actions/labels";
import { createList, moveList, updateList } from "@/server/actions/lists";
import { type ActionResult, fail, ok } from "@/server/actions/result";
import { db } from "@/server/db";
import { runAsMcpUser } from "@/server/mcp-context";
import { listActivity, undoActivity, UndoError } from "@/server/activity";
import {
  createBoardFromTemplate,
  createCardFromTemplate,
  getTemplates,
  saveBoardAsTemplate,
  saveCardAsTemplate,
} from "@/server/actions/templates";
import {
  accountLabel,
  KDP_ACCOUNT_VALUES,
  KDP_ACCOUNTS,
  type KdpAccount,
  monthWeeks,
  parseMonth,
  weekStartOf,
} from "@/lib/kdp";
import {
  createKdpTask,
  deleteKdpTask,
  moveKdpTask,
  shiftKdpPlannedWeek,
  updateKdpTask,
} from "@/server/actions/kdp";
import { registerContentTools } from "@/server/mcp/content-tools";
import { getSuperBoard } from "@/server/queries/aggregate";
import { getKdpSlotSettings, getKdpTasks } from "@/server/queries/kdp";
import { KDP_FORMATS } from "@/lib/kdp-books";
import { FOLDER_OVERRIDES, folderScanSchema } from "@/lib/kdp-unpublished";
import { slotUsage } from "@/lib/kdp-slots";
import { getKdpBooks } from "@/server/queries/kdp-books";
import { setKdpGoal } from "@/server/actions/kdp-goals";
import { setKdpTitleAlias } from "@/server/actions/kdp-sales";
import { weekStartOf as kdpWeekStartOf, todayIn } from "@/lib/kdp";
import { duePayouts, yearTransfers } from "@/lib/kdp-finance";
import { getPayouts } from "@/server/queries/kdp-finance";
import { getKdpGoals } from "@/server/queries/kdp-goals";
import { getWeeklyReview } from "@/server/queries/review";
import { getPenNameSummary, getSalesSummary } from "@/server/queries/kdp-sales";
import { getPenNameRegistry } from "@/server/queries/kdp-pen-names";
import { savePenName } from "@/server/actions/kdp-pen-names";
import { getStats } from "@/server/queries/stats";
import { compareAttachments } from "@/server/queries/compare";
import { getArchive } from "@/server/queries/archive";
import { getBoard, getBoards } from "@/server/queries/boards";
import { getCalendarCards } from "@/server/queries/calendar";
import { loadCardDetail } from "@/server/queries/card-detail";
import { searchCards } from "@/server/queries/search";

type ToolAnnotations = {
  readOnlyHint?: boolean;
  destructiveHint?: boolean;
  idempotentHint?: boolean;
};

/** The app is single-user: dates without a zone are read in the owner's. */
const DEFAULT_TIME_ZONE = process.env.DEFAULT_TIME_ZONE ?? "Europe/Rome";

const READ: ToolAnnotations = { readOnlyHint: true };
const WRITE: ToolAnnotations = { readOnlyHint: false, destructiveHint: false };
const DELETE: ToolAnnotations = { readOnlyHint: false, destructiveHint: true };

const id = (what: string) => z.string().min(1).max(64).describe(`ID of the ${what}`);
const isoDate = z.iso
  .datetime({ offset: true })
  .describe("ISO 8601 date-time with offset, e.g. 2026-10-05T09:00:00+02:00");
const nullableDate = isoDate.nullable().optional();
const priority = z
  .number()
  .int()
  .min(0)
  .max(4)
  .nullable()
  .optional()
  .describe("Priority from 0 (highest, P0) to 4 (lowest); null clears it");
const recurrence = z
  .object({
    rule: z.enum(RECURRENCE_RULES),
    interval: z.number().int().min(1).max(365).default(1),
    timeZone: z
      .string()
      .default(DEFAULT_TIME_ZONE)
      .describe(`IANA time zone of the due time, default ${DEFAULT_TIME_ZONE}`),
  })
  .nullable()
  .optional()
  .describe(
    "Repeat rule; requires a due date. Completing the card creates the next occurrence. null removes it",
  );
const index = z
  .number()
  .int()
  .min(0)
  .optional()
  .describe("0-based target position among the other items; omit to put it last");

function colorSchema(colors: readonly { value: string; name: string }[]) {
  const names = colors.map((color) => `${color.name} (${color.value})`).join(", ");
  return z
    .string()
    .transform((value, ctx) => {
      const match = colors.find(
        (color) =>
          color.value.toLowerCase() === value.trim().toLowerCase() ||
          color.name.toLowerCase() === value.trim().toLowerCase(),
      );
      if (!match) {
        ctx.addIssue({ code: "custom", message: `Unknown color. Use one of: ${names}` });
        return z.NEVER;
      }
      return match.value;
    })
    .describe(`Color name or hex: ${names}`);
}
const boardColor = colorSchema(BOARD_COLORS);
const labelColor = colorSchema(LABEL_COLORS);

function textResult(value: unknown, isError = false) {
  return {
    content: [
      {
        type: "text" as const,
        text: typeof value === "string" ? value : JSON.stringify(value, null, 2),
      },
    ],
    isError,
  };
}

/**
 * Registers a tool whose body runs as the token's user, so the Server Actions'
 * auth checks pass. Failures become MCP tool errors the model can read.
 */
function defineTool<S extends z.ZodObject>(
  server: McpServer,
  name: string,
  config: { title: string; description: string; inputSchema: S; annotations: ToolAnnotations },
  run: (input: z.output<S>) => Promise<ActionResult<unknown>>,
) {
  // Erase the generic: the SDK's callback type only resolves for a concrete schema.
  const inputSchema: z.ZodObject = config.inputSchema;
  server.registerTool(name, { ...config, inputSchema }, async (input, ctx) => {
    const email = ctx.http?.authInfo?.extra?.email;
    if (typeof email !== "string") return textResult("Non autorizzato.", true);
    try {
      const result = await runAsMcpUser({ email }, () => run(input as z.output<S>));
      return result.ok ? textResult(result.data ?? { ok: true }) : textResult(result.error, true);
    } catch (error) {
      console.error(`MCP tool ${name} failed`, error);
      return textResult("Errore interno del server.", true);
    }
  });
}

/** Unwraps a chain of actions: the first failure wins. */
async function chain(...steps: (() => Promise<ActionResult<unknown>>)[]): Promise<ActionResult> {
  for (const step of steps) {
    const result = await step();
    if (!result.ok) return result;
  }
  return ok(undefined);
}

async function cardDetail(cardId: string) {
  const card = await loadCardDetail(cardId);
  if (!card) return fail("Card non trovata.");
  const { labelIds, ...rest } = card;
  return ok({
    ...rest,
    labels: card.board.labels.filter((label) => labelIds.includes(label.id)),
    board: { id: card.board.id, title: card.board.title },
  });
}

/** Neighbour IDs that place an item at `target` among `siblings` (which exclude it). */
function neighboursAt(siblings: { id: string }[], target: number | undefined) {
  const at = Math.min(target ?? siblings.length, siblings.length);
  return { beforeId: siblings[at - 1]?.id ?? null, afterId: siblings[at]?.id ?? null };
}

export function registerTools(server: McpServer) {
  // ---- Read ----

  defineTool(
    server,
    "list_boards",
    {
      title: "List boards",
      description: "Lists the active (non-archived) boards in display order.",
      inputSchema: z.object({}),
      annotations: READ,
    },
    async () => ok(await getBoards()),
  );

  defineTool(
    server,
    "get_board",
    {
      title: "Get board",
      description:
        "Returns a board with its labels and its active lists, each with its active cards in order " +
        "(title, due date, completed flag, label IDs, checklist progress).",
      inputSchema: z.object({ boardId: id("board") }),
      annotations: READ,
    },
    async ({ boardId }) => {
      const board = await getBoard(boardId);
      return board ? ok(board) : fail("Board non trovata.");
    },
  );

  defineTool(
    server,
    "get_card",
    {
      title: "Get card",
      description:
        "Returns a card's full details: description (markdown), dates, completed and archived flags, " +
        "list, board, labels and checklists with their items.",
      inputSchema: z.object({ cardId: id("card") }),
      annotations: READ,
    },
    ({ cardId }) => cardDetail(cardId),
  );

  defineTool(
    server,
    "search_cards",
    {
      title: "Search cards",
      description:
        "Case-insensitive search on card titles and descriptions across all active boards (max 50 results).",
      inputSchema: z.object({ query: z.string().trim().min(1).max(200) }),
      annotations: READ,
    },
    async ({ query }) => ok(await searchCards(query)),
  );

  defineTool(
    server,
    "list_due_cards",
    {
      title: "List cards by due date",
      description:
        "Lists active cards whose due date falls between `from` and `to` (inclusive), " +
        "optionally filtered by board or label. Dates are returned in UTC.",
      inputSchema: z.object({
        from: isoDate,
        to: isoDate,
        boardId: id("board").optional(),
        labelId: id("label").optional(),
      }),
      annotations: READ,
    },
    async ({ from, to, boardId, labelId }) => {
      const start = new Date(from);
      const end = new Date(to);
      if (start > end) return fail("`from` deve precedere `to`.");
      return ok(await getCalendarCards({ from: start, to: end, boardId, labelId }));
    },
  );

  defineTool(
    server,
    "get_super_board",
    {
      title: "Get super board",
      description:
        "Returns every active card with priority P0 (expedite) or P1 across all boards, with its " +
        "board, list, labels and due date. Use it to answer what matters most right now.",
      inputSchema: z.object({}),
      annotations: READ,
    },
    async () => ok((await getSuperBoard()).cards),
  );

  defineTool(
    server,
    "list_activity",
    {
      title: "List activity",
      description:
        "Lists recent changes (newest first) made by the user or by Claude, optionally for one " +
        "card or board. Entries with undoable: true can be reverted with undo_activity.",
      inputSchema: z.object({
        cardId: id("card").optional(),
        boardId: id("board").optional(),
        limit: z.number().int().min(1).max(100).default(30),
      }),
      annotations: READ,
    },
    async ({ cardId, boardId, limit }) => ok(await listActivity({ cardId, boardId, take: limit })),
  );

  defineTool(
    server,
    "undo_activity",
    {
      title: "Undo activity",
      description:
        "Reverts one change from list_activity. Refused when a later change touched the same " +
        "records (undo that one first) or when the change cannot be undone (permanent deletions).",
      inputSchema: z.object({ activityId: id("activity entry") }),
      annotations: WRITE,
    },
    async ({ activityId }) => {
      try {
        return ok(await undoActivity(activityId));
      } catch (error) {
        if (error instanceof UndoError) return fail(error.message);
        throw error;
      }
    },
  );

  // ---- Templates ----

  defineTool(
    server,
    "list_templates",
    {
      title: "List templates",
      description: "Lists saved board and card templates (id, kind, name, short description).",
      inputSchema: z.object({ kind: z.enum(["board", "card"]).optional() }),
      annotations: READ,
    },
    ({ kind }) => getTemplates(kind),
  );

  defineTool(
    server,
    "save_board_as_template",
    {
      title: "Save board as template",
      description:
        "Saves a board's lists and labels (and optionally its cards) as a reusable template.",
      inputSchema: z.object({
        boardId: id("board"),
        name: z.string(),
        includeCards: z.boolean().default(false),
      }),
      annotations: WRITE,
    },
    (input) => saveBoardAsTemplate(input),
  );

  defineTool(
    server,
    "save_card_as_template",
    {
      title: "Save card as template",
      description:
        "Saves a card's title, description, priority, labels and checklists as a reusable template.",
      inputSchema: z.object({ cardId: id("card"), name: z.string() }),
      annotations: WRITE,
    },
    (input) => saveCardAsTemplate(input),
  );

  defineTool(
    server,
    "create_board_from_template",
    {
      title: "Create board from template",
      description: "Creates a new board from a board template. Returns the new board id.",
      inputSchema: z.object({
        templateId: id("template"),
        title: z.string(),
        color: boardColor.optional(),
      }),
      annotations: WRITE,
    },
    (input) => createBoardFromTemplate(input),
  );

  defineTool(
    server,
    "create_card_from_template",
    {
      title: "Create card from template",
      description:
        "Adds a card from a card template at the bottom of a list; missing labels are created on " +
        "the list's board. Returns the card.",
      inputSchema: z.object({ templateId: id("template"), listId: id("list") }),
      annotations: WRITE,
    },
    async (input) => {
      const created = await createCardFromTemplate(input);
      return created.ok ? cardDetail(created.data.card.id) : created;
    },
  );

  defineTool(
    server,
    "get_stats",
    {
      title: "Get statistics",
      description:
        "Productivity statistics: open, overdue and P0/P1 card counts, completion times of the " +
        "last ~13 weeks (ISO, UTC), overdue cards per board, and average days open cards have " +
        "spent in their current list (lists with the same name merged).",
      inputSchema: z.object({}),
      annotations: READ,
    },
    async () => ok(await getStats()),
  );

  defineTool(
    server,
    "compare_attachments",
    {
      title: "Compare two document attachments",
      description:
        "Compares two versions of a document attached to cards (.docx, .txt or .md; get the " +
        "IDs from get_card). Returns counts of edited, added and removed paragraphs and words, " +
        "then each change with its 1-based paragraph number in the old and/or new file. Edited " +
        "paragraphs mark removed text as [-...-] and added text as {+...+}. Whitespace and empty " +
        "paragraphs are ignored unless ignoreWhitespace is false.",
      inputSchema: z.object({
        oldAttachmentId: id("attachment holding the older version"),
        newAttachmentId: id("attachment holding the newer version"),
        ignoreWhitespace: z.boolean().optional(),
        ignoreCase: z.boolean().optional(),
        ignoreTypography: z
          .boolean()
          .optional()
          .describe("Treat typographic quotes, dashes and ellipses as their plain forms"),
        maxChanges: z.number().int().min(1).max(500).optional().describe("Default 100"),
      }),
      annotations: READ,
    },
    async ({ oldAttachmentId, newAttachmentId, maxChanges, ...options }) =>
      compareAttachments(oldAttachmentId, newAttachmentId, options, maxChanges),
  );

  defineTool(
    server,
    "list_archived",
    {
      title: "List archived items",
      description: "Lists archived boards, lists and cards (most recent first).",
      inputSchema: z.object({}),
      annotations: READ,
    },
    async () => ok(await getArchive()),
  );

  // ---- Boards and lists ----

  defineTool(
    server,
    "create_board",
    {
      title: "Create board",
      description: "Creates a board at the end of the board list.",
      inputSchema: z.object({ title: z.string(), color: boardColor.optional() }),
      annotations: WRITE,
    },
    ({ title, color }) => createBoard({ title, color: color ?? DEFAULT_BOARD_COLOR }),
  );

  defineTool(
    server,
    "update_board",
    {
      title: "Update board",
      description: "Renames, recolors, archives (archived: true) or restores a board.",
      inputSchema: z.object({
        boardId: id("board"),
        title: z.string().optional(),
        color: boardColor.optional(),
        archived: z.boolean().optional(),
      }),
      annotations: WRITE,
    },
    ({ boardId, ...changes }) => updateBoard({ id: boardId, ...changes }),
  );

  defineTool(
    server,
    "create_list",
    {
      title: "Create list",
      description: "Adds a list at the end of a board.",
      inputSchema: z.object({ boardId: id("board"), title: z.string() }),
      annotations: WRITE,
    },
    ({ boardId, title }) => createList({ boardId, title }),
  );

  defineTool(
    server,
    "update_list",
    {
      title: "Update list",
      description: "Renames, archives (archived: true) or restores a list.",
      inputSchema: z.object({
        listId: id("list"),
        title: z.string().optional(),
        archived: z.boolean().optional(),
      }),
      annotations: WRITE,
    },
    ({ listId, ...changes }) => updateList({ id: listId, ...changes }),
  );

  defineTool(
    server,
    "move_list",
    {
      title: "Move list",
      description: "Reorders a list within its board.",
      inputSchema: z.object({ listId: id("list"), index }),
      annotations: WRITE,
    },
    async ({ listId, index: target }) => {
      const list = await db.list.findUnique({ where: { id: listId }, select: { boardId: true } });
      if (!list) return fail("Lista non trovata.");
      const siblings = await db.list.findMany({
        where: { boardId: list.boardId, archived: false, id: { not: listId } },
        orderBy: { position: "asc" },
        select: { id: true },
      });
      return moveList({ id: listId, ...neighboursAt(siblings, target) });
    },
  );

  // ---- Cards ----

  defineTool(
    server,
    "create_card",
    {
      title: "Create card",
      description:
        "Adds a card at the bottom of a list, optionally with description (markdown), dates, priority and labels " +
        "(label IDs from the same board). Returns the created card.",
      inputSchema: z.object({
        listId: id("list"),
        title: z.string(),
        description: z.string().optional(),
        startDate: nullableDate,
        dueDate: nullableDate,
        priority,
        recurrence,
        labelIds: z.array(id("label")).max(20).optional(),
      }),
      annotations: WRITE,
    },
    async ({
      listId,
      title,
      description,
      startDate,
      dueDate,
      priority: level,
      recurrence: repeat,
      labelIds,
    }) => {
      const created = await createCard({ listId, title });
      if (!created.ok) return created;
      const cardId = created.data.id;
      const result = await chain(
        () =>
          description !== undefined || startDate || dueDate || level != null || repeat
            ? updateCardDetails({
                id: cardId,
                description,
                startDate,
                dueDate,
                priority: level,
                recurrence: repeat,
              })
            : Promise.resolve(ok(undefined)),
        ...(labelIds ?? []).map(
          (labelId) => () => setCardLabel({ cardId, labelId, assigned: true }),
        ),
      );
      if (!result.ok) return fail(`Card creata (${cardId}), ma: ${result.error}`);
      return cardDetail(cardId);
    },
  );

  defineTool(
    server,
    "update_card",
    {
      title: "Update card",
      description:
        "Updates a card: title, description (markdown; empty string clears it), start and due dates " +
        "(null clears), completed flag, priority (0-4, null clears), repeat rule, archived flag. " +
        "Only the given fields change. Completing a recurring card creates its next occurrence, " +
        "returned as nextOccurrence. Returns the card.",
      inputSchema: z.object({
        cardId: id("card"),
        title: z.string().optional(),
        description: z.string().nullable().optional(),
        startDate: nullableDate,
        dueDate: nullableDate,
        completed: z.boolean().optional(),
        priority,
        recurrence,
        archived: z.boolean().optional(),
      }),
      annotations: WRITE,
    },
    async ({
      cardId,
      title,
      archived,
      description,
      startDate,
      dueDate,
      completed,
      priority: level,
      recurrence: repeat,
    }) => {
      const renamed =
        title !== undefined || archived !== undefined
          ? await updateCard({ id: cardId, title, archived })
          : ok(undefined);
      if (!renamed.ok) return renamed;
      let nextOccurrence: string | null = null;
      if (
        [description, startDate, dueDate, completed, level, repeat].some((v) => v !== undefined)
      ) {
        const updated = await updateCardDetails({
          id: cardId,
          description,
          startDate,
          dueDate,
          completed,
          priority: level,
          recurrence: repeat,
        });
        if (!updated.ok) return updated;
        nextOccurrence = updated.data.next?.card.id ?? null;
      }
      const detail = await cardDetail(cardId);
      return detail.ok && nextOccurrence ? ok({ ...detail.data, nextOccurrence }) : detail;
    },
  );

  defineTool(
    server,
    "move_card",
    {
      title: "Move card",
      description:
        "Moves a card to a list (also on another board) at the given position. " +
        "Moving to another board removes its labels, which belong to the original board.",
      inputSchema: z.object({ cardId: id("card"), listId: id("list"), index }),
      annotations: WRITE,
    },
    async ({ cardId, listId, index: target }) => {
      const [card, list] = await Promise.all([
        db.card.findUnique({
          where: { id: cardId },
          select: { list: { select: { boardId: true } } },
        }),
        db.list.findUnique({ where: { id: listId }, select: { boardId: true } }),
      ]);
      if (!card || !list) return fail("Card o lista non trovata.");
      if (card.list.boardId !== list.boardId) {
        const moved = await moveCardToList({ id: cardId, listId, placement: "bottom" });
        if (!moved.ok || target === undefined) return moved.ok ? cardDetail(cardId) : moved;
      }
      const siblings = await db.card.findMany({
        where: { listId, archived: false, id: { not: cardId } },
        orderBy: { position: "asc" },
        select: { id: true },
      });
      const moved = await moveCard({ id: cardId, listId, ...neighboursAt(siblings, target) });
      return moved.ok ? cardDetail(cardId) : moved;
    },
  );

  defineTool(
    server,
    "copy_card",
    {
      title: "Copy card",
      description:
        "Copies a card to the bottom of a list, with description, dates and optionally labels " +
        "(same board only) and checklists.",
      inputSchema: z.object({
        cardId: id("card"),
        listId: id("list"),
        title: z.string().optional().describe("Defaults to the original title"),
        keepLabels: z.boolean().default(true),
        keepChecklists: z.boolean().default(true),
      }),
      annotations: WRITE,
    },
    async ({ cardId, listId, title, keepLabels, keepChecklists }) => {
      const source = await db.card.findUnique({ where: { id: cardId }, select: { title: true } });
      if (!source) return fail("Card non trovata.");
      const copied = await copyCard({
        id: cardId,
        listId,
        title: title ?? source.title,
        placement: "bottom",
        keepLabels,
        keepChecklists,
      });
      return copied.ok ? cardDetail(copied.data.card.id) : copied;
    },
  );

  defineTool(
    server,
    "restore",
    {
      title: "Restore archived item",
      description:
        "Restores an archived board, list or card (restoring a card also restores its list and board).",
      inputSchema: z.object({ type: z.enum(["board", "list", "card"]), id: id("item") }),
      annotations: WRITE,
    },
    ({ type, id: itemId }) =>
      type === "board"
        ? restoreBoard(itemId)
        : type === "list"
          ? restoreList(itemId)
          : restoreCard(itemId),
  );

  // ---- Labels ----

  defineTool(
    server,
    "create_label",
    {
      title: "Create label",
      description: "Creates a label on a board.",
      inputSchema: z.object({ boardId: id("board"), name: z.string(), color: labelColor }),
      annotations: WRITE,
    },
    ({ boardId, name, color }) => createLabel({ boardId, name, color }),
  );

  defineTool(
    server,
    "update_label",
    {
      title: "Update label",
      description: "Renames or recolors a label.",
      inputSchema: z.object({
        labelId: id("label"),
        name: z.string().optional(),
        color: labelColor.optional(),
      }),
      annotations: WRITE,
    },
    ({ labelId, ...changes }) => updateLabel({ id: labelId, ...changes }),
  );

  defineTool(
    server,
    "delete_label",
    {
      title: "Delete label",
      description: "Deletes a label and removes it from every card.",
      inputSchema: z.object({ labelId: id("label") }),
      annotations: DELETE,
    },
    ({ labelId }) => deleteLabel(labelId),
  );

  defineTool(
    server,
    "set_card_label",
    {
      title: "Add or remove a card label",
      description: "Adds (assigned: true) or removes (assigned: false) a board label on a card.",
      inputSchema: z.object({ cardId: id("card"), labelId: id("label"), assigned: z.boolean() }),
      annotations: { ...WRITE, idempotentHint: true },
    },
    (input) => setCardLabel(input),
  );

  // ---- Checklists ----

  defineTool(
    server,
    "create_checklist",
    {
      title: "Create checklist",
      description: "Adds a checklist to a card, optionally with items. Returns the card.",
      inputSchema: z.object({
        cardId: id("card"),
        title: z.string(),
        items: z.array(z.string()).max(100).optional(),
      }),
      annotations: WRITE,
    },
    async ({ cardId, title, items }) => {
      const created = await createChecklist({ cardId, title });
      if (!created.ok) return created;
      // Sequential: each item is positioned after the previous one.
      const result = await chain(
        ...(items ?? []).map(
          (text) => () => createChecklistItem({ checklistId: created.data.id, text }),
        ),
      );
      return result.ok ? cardDetail(cardId) : result;
    },
  );

  defineTool(
    server,
    "rename_checklist",
    {
      title: "Rename checklist",
      description: "Renames a checklist.",
      inputSchema: z.object({ checklistId: id("checklist"), title: z.string() }),
      annotations: WRITE,
    },
    ({ checklistId, title }) => renameChecklist({ id: checklistId, title }),
  );

  defineTool(
    server,
    "delete_checklist",
    {
      title: "Delete checklist",
      description: "Deletes a checklist and its items.",
      inputSchema: z.object({ checklistId: id("checklist") }),
      annotations: DELETE,
    },
    ({ checklistId }) => deleteChecklist(checklistId),
  );

  defineTool(
    server,
    "add_checklist_item",
    {
      title: "Add checklist item",
      description: "Appends an item to a checklist.",
      inputSchema: z.object({ checklistId: id("checklist"), text: z.string() }),
      annotations: WRITE,
    },
    ({ checklistId, text }) => createChecklistItem({ checklistId, text }),
  );

  defineTool(
    server,
    "update_checklist_item",
    {
      title: "Update checklist item",
      description: "Edits an item's text and/or marks it done or not done.",
      inputSchema: z.object({
        itemId: id("checklist item"),
        text: z.string().optional(),
        done: z.boolean().optional(),
      }),
      annotations: WRITE,
    },
    ({ itemId, ...changes }) => updateChecklistItem({ id: itemId, ...changes }),
  );

  defineTool(
    server,
    "delete_checklist_item",
    {
      title: "Delete checklist item",
      description: "Deletes a checklist item.",
      inputSchema: z.object({ itemId: id("checklist item") }),
      annotations: DELETE,
    },
    ({ itemId }) => deleteChecklistItem(itemId),
  );

  // ---- KDP calendar ----

  const kdpAccount = z
    .enum(KDP_ACCOUNT_VALUES)
    .describe(`KDP account: ${KDP_ACCOUNTS.map((a) => `"${a.value}" (${a.label})`).join(", ")}`);
  const kdpTrack = z
    .enum(["planned", "actual"])
    .describe(
      'Sub-lane of the account: "planned" (Pianificato, what is scheduled) or "actual" (Reale, what really happened)',
    );
  const kdpWeek = z
    .string()
    .describe(
      "Any day of the week as YYYY-MM-DD; weeks run Sunday to Saturday and are stored by their Sunday",
    );

  const kdpFormats = z
    .array(z.enum(KDP_FORMATS))
    .describe(
      "Formats the task publishes (ebook, paperback, hardcover); in the actual lane each uses a weekly slot",
    );

  defineTool(
    server,
    "list_kdp_tasks",
    {
      title: "List KDP calendar tasks",
      description:
        "Lists the tasks of the KDP calendar (separate from boards): weekly tasks in one lane per account " +
        `(${KDP_ACCOUNT_VALUES.join(", ")}), each split into "planned" and "actual". Give a month (YYYY-MM, all ` +
        "weeks touching it) or a range of weeks.",
      inputSchema: z.object({
        month: z.string().optional().describe("Month as YYYY-MM"),
        fromWeek: kdpWeek.optional(),
        toWeek: kdpWeek.optional(),
      }),
      annotations: READ,
    },
    async ({ month, fromWeek, toWeek }) => {
      if (month !== undefined) {
        const valid = parseMonth(month);
        if (!valid) return fail("Mese non valido (usa AAAA-MM).");
        const weeks = monthWeeks(valid);
        return ok(await getKdpTasks(weeks[0], weeks[weeks.length - 1]));
      }
      const from = fromWeek ? weekStartOf(fromWeek) : null;
      const to = toWeek ? weekStartOf(toWeek) : from;
      if (!from || !to) return fail("Indica month oppure fromWeek (e opzionalmente toWeek).");
      return ok(await getKdpTasks(from, to));
    },
  );

  defineTool(
    server,
    "create_kdp_task",
    {
      title: "Create KDP calendar task",
      description:
        "Adds a task to a week of the KDP calendar, at the end of the account's planned (default) " +
        "or actual lane.",
      inputSchema: z.object({
        title: z.string(),
        week: kdpWeek,
        account: kdpAccount,
        track: kdpTrack.optional(),
        notes: z.string().optional(),
        formats: kdpFormats.optional(),
      }),
      annotations: WRITE,
    },
    (input) => createKdpTask(input),
  );

  defineTool(
    server,
    "get_kdp_slots",
    {
      title: "Get KDP weekly publishing slots",
      description:
        "Weekly KDP publishing slots per account and format (KDP allows a few new titles per format " +
        "each week, 2 by default, editable in the app): limit, used (actual-lane tasks carrying the " +
        "format, plus manual corrections) and left. Give any day of the week; all accounts unless one is given.",
      inputSchema: z.object({ week: kdpWeek, account: kdpAccount.optional() }),
      annotations: READ,
    },
    async ({ week, account }) => {
      const start = weekStartOf(week);
      if (!start) return fail("Settimana non valida (usa AAAA-MM-GG).");
      const [tasks, { limits, adjustments }] = await Promise.all([
        getKdpTasks(start, start),
        getKdpSlotSettings(),
      ]);
      const accounts = account ? [account] : KDP_ACCOUNT_VALUES;
      return ok({
        week: start,
        accounts: accounts.map((a) => ({
          account: a,
          slots: slotUsage(tasks, a, start, limits, adjustments),
        })),
      });
    },
  );

  defineTool(
    server,
    "update_kdp_task",
    {
      title: "Update KDP calendar task",
      description:
        "Edits a KDP task's title, notes or done flag, and/or moves it to another week, account or " +
        "track (appended at the end of the target lane).",
      inputSchema: z.object({
        taskId: id("KDP task"),
        title: z.string().optional(),
        notes: z.string().nullable().optional().describe("null clears the notes"),
        done: z.boolean().optional(),
        formats: kdpFormats.optional(),
        week: kdpWeek.optional(),
        account: kdpAccount.optional(),
        track: kdpTrack.optional(),
      }),
      annotations: WRITE,
    },
    async ({ taskId, week, account, track, ...changes }) => {
      const steps: (() => Promise<ActionResult<unknown>>)[] = [];
      if (Object.values(changes).some((value) => value !== undefined)) {
        steps.push(() => updateKdpTask({ id: taskId, ...changes }));
      }
      if (week !== undefined || account !== undefined || track !== undefined) {
        steps.push(async () => {
          const task = await db.kdpTask.findUnique({
            where: { id: taskId },
            select: { week: true, account: true },
          });
          if (!task) return fail("Attività non trovata.");
          return moveKdpTask({
            id: taskId,
            week: week ?? task.week.toISOString().slice(0, 10),
            account: account ?? (task.account as KdpAccount),
            track,
          });
        });
      }
      return chain(...steps);
    },
  );

  defineTool(
    server,
    "delete_kdp_task",
    {
      title: "Delete KDP calendar task",
      description: "Deletes a KDP calendar task (can be undone from the activity log).",
      inputSchema: z.object({ taskId: id("KDP task") }),
      annotations: DELETE,
    },
    ({ taskId }) => deleteKdpTask(taskId),
  );

  defineTool(
    server,
    "shift_kdp_planned_week",
    {
      title: "Shift a planned KDP week",
      description:
        'Moves every task of an account\'s "planned" lane in a week (done ones too) to the ' +
        "following week, after the tasks already there, keeping their order. Can be undone " +
        "from the activity log.",
      inputSchema: z.object({ week: kdpWeek, account: kdpAccount }),
      annotations: WRITE,
    },
    ({ week, account }) => shiftKdpPlannedWeek({ week, account }),
  );

  // ---- KDP books ----

  defineTool(
    server,
    "list_kdp_books",
    {
      title: "List KDP books",
      description:
        "Lists the books imported from the KDP Bookshelf (both accounts): title, series, author " +
        "(pen name), formats " +
        "with status, ASIN, price and Amazon link, and the board cards linked to each book " +
        '(status "confirmed", or "suggested" = waiting for the user\'s confirmation). ' +
        "Filter by text (title, series, author or ASIN), account or link state.",
      inputSchema: z.object({
        query: z.string().max(200).optional(),
        account: kdpAccount.optional(),
        links: z
          .enum(["any", "unlinked", "suggested"])
          .default("any")
          .describe('"unlinked": no confirmed card; "suggested": has suggestions to confirm'),
      }),
      annotations: READ,
    },
    async ({ query, account, links }) => {
      const needle = query?.trim().toLowerCase();
      const books = (await getKdpBooks()).filter(
        (book) =>
          (!account || book.account === account) &&
          (links !== "unlinked" || !book.links.some((l) => l.status === "confirmed")) &&
          (links !== "suggested" || book.links.some((l) => l.status === "suggested")) &&
          (!needle ||
            `${book.title} ${book.series ?? ""} ${book.author ?? ""}`
              .toLowerCase()
              .includes(needle) ||
            book.formats.some((f) => f.asin?.toLowerCase().includes(needle))),
      );
      return ok(books);
    },
  );

  defineTool(
    server,
    "set_kdp_book_link",
    {
      title: "Link or unlink a KDP book and a card",
      description:
        'Links a card to a KDP book ("confirmed", also to confirm a suggestion) or unlinks it ' +
        '("rejected": a rejected pair is never suggested again). Can be undone.',
      inputSchema: z.object({
        bookId: id("KDP book"),
        cardId: id("card"),
        status: z.enum(["confirmed", "rejected"]),
      }),
      annotations: WRITE,
    },
    (input) => setKdpBookLink(input),
  );

  defineTool(
    server,
    "refresh_kdp_suggestions",
    {
      title: "Recompute KDP book-card suggestions",
      description:
        "Matches the active cards against the KDP books by title and market: certain matches are " +
        "linked, the others become suggestions to confirm. Confirmed and rejected pairs are kept.",
      inputSchema: z.object({}),
      annotations: WRITE,
    },
    () => refreshKdpSuggestions(),
  );

  defineTool(
    server,
    "get_kdp_sales",
    {
      title: "Get KDP sales",
      description:
        "Sales imported from the KDP Reports (both accounts): units, KENP pages read and royalties " +
        "(EUR, KDP estimates) between two dates, with totals per month, marketplace, format " +
        "(eBook, paperback, hardcover, KENP, with percent shares) and book (ASINs included; sorted " +
        "by royalty, so the first five are the top titles). Use it for data-driven questions: best sellers, trends, markets, formats. " +
        "For today pass today's date (Europe/Rome) as from and to: KDP updates its reports a few " +
        "hours late, so today is partial. negativeOnly keeps only the returns (KDP nets them into " +
        "the day they happen) as positive amounts lost, with each movement listed.",
      inputSchema: z.object({
        from: z
          .string()
          .regex(/^\d{4}-\d{2}-\d{2}$/)
          .describe("First day, YYYY-MM-DD"),
        to: z
          .string()
          .regex(/^\d{4}-\d{2}-\d{2}$/)
          .describe("Last day, YYYY-MM-DD"),
        account: kdpAccount.optional(),
        negativeOnly: z
          .boolean()
          .optional()
          .describe("Only returns: units, KENP and royalty below zero, as amounts lost"),
      }),
      annotations: READ,
    },
    async ({ from, to, account, negativeOnly }) =>
      from > to
        ? fail("Intervallo non valido.")
        : ok(await getSalesSummary(from, to, account, negativeOnly ?? false)),
  );

  defineTool(
    server,
    "list_kdp_pen_name_profiles",
    {
      title: "List the pen name registry",
      description:
        "Every KDP pen name (author line of the Bookshelf books, plus registry entries without " +
        "books yet) with its saved details (owner, website, email, Amazon author page, social, " +
        "languages, genres, bio, notes), its accounts and its books with each format's status, " +
        "ASIN and price. Filter by text on the name.",
      inputSchema: z.object({ query: z.string().max(200).optional() }),
      annotations: READ,
    },
    async ({ query }) => {
      const needle = query?.trim().toLowerCase();
      const registry = await getPenNameRegistry();
      return ok(
        registry
          .filter((e) => !needle || e.name.toLowerCase().includes(needle))
          .map((e) => ({
            name: e.name,
            profile: e.profile,
            accounts: e.accounts.map(accountLabel),
            published: e.published,
            books: e.books.map((b) => ({
              title: b.title,
              account: accountLabel(b.account),
              series: b.series,
              stillOnBookshelf: !b.missing,
              formats: b.formats.map((f) => ({
                format: f.format,
                status: f.status,
                asin: f.asin,
                price: f.price,
              })),
            })),
          })),
      );
    },
  );

  defineTool(
    server,
    "save_kdp_pen_name_profile",
    {
      title: "Save a pen name's details",
      description:
        "Creates or updates the registry entry of a pen name (the name exactly as on the books). " +
        "Only the given fields change; an empty string clears one. Website and Amazon page must " +
        "be http(s) links.",
      inputSchema: z.object({
        name: z.string().min(1).max(200),
        owner: z.string().max(200).optional().describe("Person or company behind it"),
        website: z.string().max(500).optional(),
        email: z.string().max(200).optional(),
        amazonUrl: z.string().max(500).optional().describe("Amazon author page"),
        instagram: z.string().max(200).optional(),
        facebook: z.string().max(200).optional(),
        tiktok: z.string().max(200).optional(),
        languages: z.string().max(100).optional().describe('e.g. "IT, ES"'),
        genres: z.string().max(300).optional(),
        bio: z.string().max(5000).optional(),
        notes: z.string().max(5000).optional(),
      }),
      annotations: WRITE,
    },
    (input) => savePenName(input),
  );

  defineTool(
    server,
    "get_kdp_pen_names",
    {
      title: "Get KDP sales by pen name",
      description:
        "Sales grouped by pen name (the author line of each KDP book) between two dates: books, " +
        "books sold, units, KENP, royalties (EUR, KDP estimates) and the previous period of the " +
        "same length, plus ad spend. With `penName`, also every book of that pen name, sold or " +
        "not, with its own figures and first/last sale.",
      inputSchema: z.object({
        from: z
          .string()
          .regex(/^\d{4}-\d{2}-\d{2}$/)
          .describe("First day, YYYY-MM-DD"),
        to: z
          .string()
          .regex(/^\d{4}-\d{2}-\d{2}$/)
          .describe("Last day, YYYY-MM-DD"),
        account: kdpAccount.optional(),
        penName: z.string().max(200).optional().describe("Pen name to detail, as listed"),
      }),
      annotations: READ,
    },
    async ({ from, to, account, penName }) =>
      from > to
        ? fail("Intervallo non valido.")
        : ok(await getPenNameSummary(from, to, account, penName)),
  );

  defineTool(
    server,
    "archive_list_cards",
    {
      title: "Archive the cards of a list",
      description:
        "Archives all the active cards of a list, or only the completed ones, keeping the list. " +
        "One activity, undoable.",
      inputSchema: z.object({
        listId: id("list"),
        onlyCompleted: z.boolean().default(false),
      }),
      annotations: WRITE,
    },
    async ({ listId, onlyCompleted }) => {
      const cards = await db.card.findMany({
        where: { listId, archived: false, ...(onlyCompleted ? { completed: true } : {}) },
        select: { id: true },
      });
      if (cards.length === 0) return fail("Nessuna card da archiviare.");
      return archiveCards({ listId, cardIds: cards.map((card) => card.id) });
    },
  );

  defineTool(
    server,
    "set_kdp_title_alias",
    {
      title: "Name an unimported sales title",
      description:
        'The sales reports list title families by ASIN (titleKey, e.g. "DIGITAL=B0..:PRINT=B0..::"); ' +
        'one that no imported Bookshelf book owns shows as "Titolo non importato". Assign it to an ' +
        "imported book of the same account (its sales join the book's) or give it a free title. " +
        "Both null remove the alias. Find titleKeys in get_kdp_sales (byBook entries with bookId null).",
      inputSchema: z.object({
        account: kdpAccount,
        titleKey: z.string().min(1).max(200),
        bookId: id("imported KDP book").nullable().optional(),
        title: z.string().max(200).nullable().optional(),
      }),
      annotations: WRITE,
    },
    ({ account, titleKey, bookId, title }) =>
      setKdpTitleAlias({ account, titleKey, bookId: bookId ?? null, title: title ?? null }),
  );

  defineTool(
    server,
    "get_weekly_review",
    {
      title: "Weekly review",
      description:
        "What happened in a week (Sunday to Saturday): cards completed and created, overdue cards, " +
        "cards due next week, KDP calendar tasks with their done state, sales of the week against " +
        "the previous one per account, top books, and month-to-date progress against royalty goals. " +
        "Defaults to the current week.",
      inputSchema: z.object({
        week: kdpWeek.optional().describe("Any day of the week; default today"),
      }),
      annotations: READ,
    },
    async ({ week }) => {
      const today = todayIn(DEFAULT_TIME_ZONE);
      const start = week ? kdpWeekStartOf(week) : kdpWeekStartOf(today);
      if (!start) return fail("Settimana non valida (usa AAAA-MM-GG).");
      return ok(await getWeeklyReview(start, today));
    },
  );

  defineTool(
    server,
    "get_kdp_payouts",
    {
      title: "Expected KDP payouts",
      description:
        "Royalty per sales month and account with the expected payment date (KDP pays about 60 days " +
        "after the month ends) and whether it is already paid, plus the sums still due per pay date. " +
        "EUR, estimates from the imported reports. Also the monthly royalty goals per account. " +
        "With `year`, also the transfers paid in that calendar year per account (cash basis, for " +
        "the Italian tax return 730): each transfer by marketplace and currency, received and due.",
      inputSchema: z.object({
        year: z.number().int().min(2000).max(2100).optional().describe("Calendar year, e.g. 2025"),
      }),
      annotations: READ,
    },
    async ({ year }) => {
      const payouts = await getPayouts(todayIn(DEFAULT_TIME_ZONE));
      return ok({
        due: duePayouts(payouts),
        payouts: payouts.slice(0, 36),
        goals: await getKdpGoals(),
        ...(year ? { yearTransfers: yearTransfers(payouts, year, KDP_ACCOUNT_VALUES) } : {}),
      });
    },
  );

  defineTool(
    server,
    "set_kdp_goal",
    {
      title: "Set monthly royalty goal",
      description:
        "Sets (or with null removes) the monthly royalty target in EUR of a KDP account.",
      inputSchema: z.object({
        account: kdpAccount,
        monthlyRoyalty: z.number().min(0).max(1_000_000).nullable(),
      }),
      annotations: { ...WRITE, idempotentHint: true },
    },
    (input) => setKdpGoal(input),
  );

  defineTool(
    server,
    "set_kdp_book_volume",
    {
      title: "Set a book's volume in its series",
      description:
        "Fixes the position of an imported KDP book inside its series (read-through on the sales " +
        "dashboard follows this order). null goes back to the number read from the title.",
      inputSchema: z.object({
        bookId: id("imported KDP book"),
        volume: z.number().int().min(1).max(999).nullable(),
      }),
      annotations: { ...WRITE, idempotentHint: true },
    },
    (input) => setKdpBookVolume(input),
  );

  // ---- Da pubblicare (books of the work folders) ----
  defineTool(
    server,
    "list_kdp_unpublished_books",
    {
      title: "List books not published yet",
      description:
        "Books found in the author's work folders (finished, in progress or only ideas), compared " +
        "with the Bookshelf of all four KDP accounts. By default only those not published. Each has " +
        "source, key, title, path, market, planned account, pen name, stage (ready/working/idea/" +
        "stopped), phase, planned date, and shelf = the matching Bookshelf book, if any (e.g. a draft).",
      inputSchema: z.object({
        query: z.string().max(200).optional().describe("Text in title, pen name or path"),
        state: z.enum(["unpublished", "published", "hidden", "all"]).default("unpublished"),
      }),
      annotations: READ,
    },
    async ({ query, state }) => {
      const needle = query?.trim().toLowerCase();
      return ok(
        (await getFolderBooks()).filter(
          (book) =>
            (state === "all" || book.state === state) &&
            (!needle ||
              `${book.title} ${book.penName ?? ""} ${book.path}`.toLowerCase().includes(needle)),
        ),
      );
    },
  );

  defineTool(
    server,
    "import_kdp_folder_books",
    {
      title: "Save a scan of the work folders",
      description:
        "Saves the books found scanning one work folder (source), to keep the page Da pubblicare up " +
        "to date. One entry per book and per edition (language or market); key is stable across scans " +
        "(folder path, plus the edition). Include published books too: the app compares titles and " +
        "ASINs with the Bookshelf by itself. title = the title on the Amazon listing when there is " +
        "one. stage: ready = package complete, only the upload is missing; working; idea; stopped = " +
        "cancelled. online = the folder says it is already on sale. complete=true only when the list " +
        "covers the whole source: books of the source not in it are removed. Choices made by the user " +
        "in the app are kept. Reuse the sources and keys returned by list_kdp_unpublished_books.",
      inputSchema: folderScanSchema,
      annotations: WRITE,
    },
    (input) => importFolderBooks(input),
  );

  defineTool(
    server,
    "set_kdp_folder_book_state",
    {
      title: "Correct the state of a scanned book",
      description:
        "Overrides the comparison with the Bookshelf for one book of the work folders: published, " +
        "unpublished or hidden; null goes back to the automatic state.",
      inputSchema: z.object({
        id: id("folder book"),
        override: z.enum(FOLDER_OVERRIDES).nullable(),
      }),
      annotations: WRITE,
    },
    (input) => setFolderBookOverride(input),
  );

  // ---- Collane (book series) ----
  const accountEnum = z
    .enum(KDP_ACCOUNT_VALUES)
    .describe("KDP account: main=Rosario, secondary=Ilaria, third=NonnoPeppe, fourth=Mario");

  defineTool(
    server,
    "list_kdp_series",
    {
      title: "List book series (Collane)",
      description:
        "Every managed book series with its account, pen name, Bookshelf series name, status and " +
        "its books in reading order: Bookshelf books (formats, ASIN, status) and planned or " +
        "in-progress ones (stage idea/working/ready/published, planned date), with publication " +
        "date (manual, or derived from the 'Online' task week or the first sale; before=true " +
        "means on or before that day), linked card and KDP task. Also the Bookshelf series names " +
        "not managed yet. Filter by text (series, pen name, title) and account.",
      inputSchema: z.object({
        query: z.string().max(200).optional(),
        account: accountEnum.optional(),
      }),
      annotations: READ,
    },
    async ({ query, account }) => {
      const needle = query?.trim().toLowerCase();
      const catalog = await getSeriesCatalog();
      const series = catalog.series.filter(
        (s) =>
          (!account || s.account === account) &&
          (!needle ||
            [s.name, s.penName, s.kdpName, ...s.rows.map((r) => r.title)]
              .filter(Boolean)
              .some((v) => v!.toLowerCase().includes(needle))),
      );
      return ok({
        series: series.map((s) => ({
          id: s.id,
          name: s.name,
          account: s.account,
          accountName: accountLabel(s.account),
          penName: s.penName,
          kdpName: s.kdpName,
          status: s.status,
          plannedVolumes: s.plannedVolumes,
          language: s.language,
          genre: s.genre,
          description: s.description,
          notes: s.notes,
          counts: s.counts,
          lastPublished: s.lastPublished,
          nextPlanned: s.nextPlanned,
          books: s.rows.map((r) => ({
            entryId: r.entryId,
            bookId: r.book?.id ?? null,
            title: r.title,
            volume: r.volume,
            stage: r.stage,
            plannedDate: r.plannedDate,
            published: r.published,
            stillOnBookshelf: r.book ? !r.book.missing : null,
            penNameOnKdp: r.book?.author ?? null,
            formats: r.book?.formats.map((f) => ({
              format: f.format,
              status: f.status,
              asin: f.asin,
              price: f.price,
            })),
            card: r.card,
            task: r.task,
            notes: r.notes,
            possibleKdpBook: r.suggestion,
          })),
        })),
        unmanagedKdpSeries: catalog.unmanaged.filter((u) => !account || u.account === account),
      });
    },
  );

  defineTool(
    server,
    "save_kdp_series",
    {
      title: "Create or update a book series",
      description:
        "Without id creates a series (name and account required). With id updates only the " +
        "given fields; an empty string clears a text. A series has one account and one pen name. " +
        "kdpName is the series name as on the KDP Bookshelf: the account's books with it join the " +
        "series automatically.",
      inputSchema: z.object({
        id: id("series").optional(),
        name: z.string().max(200).optional(),
        account: accountEnum.optional(),
        penName: z.string().max(200).optional(),
        kdpName: z.string().max(300).optional(),
        status: z.enum(["active", "paused", "completed"]).optional(),
        plannedVolumes: z.number().int().min(1).max(999).nullable().optional(),
        language: z.string().max(50).optional(),
        genre: z.string().max(200).optional(),
        description: z.string().max(5000).optional(),
        notes: z.string().max(5000).optional(),
      }),
      annotations: WRITE,
    },
    (input) => saveKdpSeries(input),
  );

  defineTool(
    server,
    "import_kdp_series",
    {
      title: "Add series from the KDP Bookshelf",
      description:
        "Creates a series for each Bookshelf series name no series covers yet (see " +
        "unmanagedKdpSeries in list_kdp_series), optionally only for one account or one name. " +
        "The pen name is the most frequent author of its books.",
      inputSchema: z.object({
        account: accountEnum.optional(),
        kdpName: z.string().max(300).optional(),
      }),
      annotations: WRITE,
    },
    (input) => importKdpSeries(input),
  );

  defineTool(
    server,
    "delete_kdp_series",
    {
      title: "Delete a book series",
      description:
        "Deletes a series and its planned books. Bookshelf books are not touched. Cannot be undone.",
      inputSchema: z.object({ id: id("series") }),
      annotations: DELETE,
    },
    (input) => deleteKdpSeries(input),
  );

  defineTool(
    server,
    "save_kdp_series_book",
    {
      title: "Add or update a book of a series",
      description:
        "Without id and bookId adds a planned book (title required). With bookId adds a KDP " +
        "Bookshelf book of the same account (or updates its details). With id (entryId from " +
        "list_kdp_series) updates it; passing bookId then links a planned book to the book it " +
        "became on KDP. volume and publishedAt of a linked book are saved on the KDP book. Only " +
        "given fields change; null clears. Dates are YYYY-MM-DD.",
      inputSchema: z.object({
        id: id("series book entry").optional(),
        seriesId: id("series"),
        bookId: id("imported KDP book").nullable().optional(),
        title: z.string().max(300).optional(),
        volume: z.number().int().min(1).max(999).nullable().optional(),
        status: z
          .enum(["idea", "working", "ready", "published"])
          .optional()
          .describe("Idea, In lavorazione, Pronto, Pubblicato"),
        plannedDate: z.string().nullable().optional().describe("Planned release, YYYY-MM-DD"),
        publishedAt: z
          .string()
          .nullable()
          .optional()
          .describe("Publication date set by hand on the KDP book, YYYY-MM-DD; null = derived"),
        notes: z.string().max(5000).optional(),
        cardId: id("card").nullable().optional(),
        taskId: id("KDP calendar task (same account)").nullable().optional(),
      }),
      annotations: WRITE,
    },
    (input) => saveKdpSeriesBook(input),
  );

  defineTool(
    server,
    "delete_kdp_series_book",
    {
      title: "Remove a book from a series",
      description:
        "Deletes a planned book, or the details kept for a Bookshelf book (it stays in the series " +
        "if KDP lists it under the series name). Undoable from the activity log.",
      inputSchema: z.object({ id: id("series book entry") }),
      annotations: DELETE,
    },
    (input) => deleteKdpSeriesBook(input),
  );

  // ---- Robotti e Robotte content calendar ----
  registerContentTools((name, config, run) => defineTool(server, name, config, run));
}
