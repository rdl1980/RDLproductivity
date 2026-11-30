import "server-only";

import { DocumentReadError, extractParagraphs, isComparableName } from "@/lib/document-text";
import {
  compareDocuments,
  DEFAULT_DIFF_OPTIONS,
  type DiffOptions,
  type DiffStats,
  displayText,
  formatInline,
} from "@/lib/text-diff";
import { type ActionResult, fail, ok } from "@/server/actions/result";
import type { AttachmentItem } from "@/server/actions/attachments";
import { readFileStream } from "@/server/attachment-storage";
import { db } from "@/server/db";

export type CompareCard = {
  id: string;
  title: string;
  boardId: string;
  /** Comparable attachments (.docx, .txt, .md), oldest first. */
  documents: AttachmentItem[];
};

/** A card and its attachments that can be compared, or null when it doesn't exist. */
export async function getCompareCard(cardId: string): Promise<CompareCard | null> {
  const card = await db.card.findUnique({
    where: { id: cardId },
    select: {
      id: true,
      title: true,
      list: { select: { boardId: true } },
      attachments: {
        orderBy: { createdAt: "asc" },
        select: { id: true, name: true, contentType: true, size: true, createdAt: true },
      },
    },
  });
  if (!card) return null;
  return {
    id: card.id,
    title: card.title,
    boardId: card.list.boardId,
    documents: card.attachments
      .filter((attachment) => isComparableName(attachment.name))
      .map((attachment) => ({ ...attachment, createdAt: attachment.createdAt.toISOString() })),
  };
}

async function readAttachmentParagraphs(
  id: string,
): Promise<{ name: string; paragraphs: string[] } | string> {
  const attachment = await db.attachment.findUnique({
    where: { id },
    select: { name: true, url: true },
  });
  if (!attachment) return `Allegato ${id} non trovato.`;
  if (!isComparableName(attachment.name)) {
    return `${attachment.name}: si possono confrontare solo file .docx, .txt e .md.`;
  }
  const file = await readFileStream(attachment.url);
  if (!file) return `${attachment.name}: file non disponibile.`;
  const bytes =
    file.body instanceof Uint8Array
      ? file.body
      : new Uint8Array(await new Response(file.body as BodyInit).arrayBuffer());
  try {
    return { name: attachment.name, paragraphs: await extractParagraphs(attachment.name, bytes) };
  } catch (error) {
    if (error instanceof DocumentReadError) return `${attachment.name}: ${error.message}`;
    throw error;
  }
}

export type AttachmentComparison = {
  old: string;
  new: string;
  stats: DiffStats;
  /** Paragraph numbers are 1-based positions in each file. */
  changes: (
    | { type: "changed"; oldParagraph: number; newParagraph: number; text: string }
    | { type: "removed"; oldParagraph: number; text: string }
    | { type: "added"; newParagraph: number; text: string }
  )[];
  truncated: boolean;
};

/** Compares two attachments for the MCP tool: [-removed-]{+added+} markup per paragraph. */
export async function compareAttachments(
  oldId: string,
  newId: string,
  options: Partial<DiffOptions> = {},
  maxChanges = 100,
): Promise<ActionResult<AttachmentComparison>> {
  const [before, after] = await Promise.all([
    readAttachmentParagraphs(oldId),
    readAttachmentParagraphs(newId),
  ]);
  if (typeof before === "string") return fail(before);
  if (typeof after === "string") return fail(after);

  const given = Object.fromEntries(
    Object.entries(options).filter(([, value]) => value !== undefined),
  ) as Partial<DiffOptions>;
  const settings: DiffOptions = { ...DEFAULT_DIFF_OPTIONS, ...given };
  const { rows, stats } = compareDocuments(before.paragraphs, after.paragraphs, settings);
  const changes: AttachmentComparison["changes"] = [];
  for (const row of rows) {
    if (row.kind === "changed") {
      changes.push({
        type: "changed",
        oldParagraph: row.a + 1,
        newParagraph: row.b + 1,
        text: formatInline(row.groups),
      });
    } else if (row.kind === "removed") {
      changes.push({
        type: "removed",
        oldParagraph: row.a + 1,
        text: displayText(before.paragraphs[row.a], settings),
      });
    } else if (row.kind === "added") {
      changes.push({
        type: "added",
        newParagraph: row.b + 1,
        text: displayText(after.paragraphs[row.b], settings),
      });
    }
  }
  return ok({
    old: before.name,
    new: after.name,
    stats,
    changes: changes.slice(0, maxChanges),
    truncated: changes.length > maxChanges,
  });
}
