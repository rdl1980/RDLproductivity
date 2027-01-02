"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";

import { FOLDER_OVERRIDES, folderScanSchema } from "@/lib/kdp-unpublished";
import { logActivity, q } from "@/server/activity";
import { db } from "@/server/db";
import { isAuthenticated } from "@/server/session";

import { type ActionResult, fail, idSchema, ok, parse, UNAUTHORIZED } from "./result";

const PATH = "/kdp/da-pubblicare";

/**
 * Saves a scan of the work folders. Books are matched by source and key, and
 * keep the user's override; a complete scan also removes the source's books
 * that are no longer in the folders.
 */
export async function importFolderBooks(
  input: unknown,
): Promise<ActionResult<{ saved: number; removed: number }>> {
  if (!(await isAuthenticated())) return fail(UNAUTHORIZED);
  const { data, error } = parse(folderScanSchema, input);
  if (!data) return fail(error);
  const { source, books, complete } = data;
  const keys = books.map((book) => book.key);
  if (new Set(keys).size !== keys.length) return fail("La scansione contiene chiavi ripetute.");

  const scannedAt = new Date();
  const removed = await db.$transaction(
    async (tx) => {
      for (const { key, plannedDate, ...book } of books) {
        const values = {
          ...book,
          market: book.market || null,
          account: book.account ?? null,
          penName: book.penName || null,
          phase: book.phase || null,
          notes: book.notes || null,
          plannedDate: plannedDate ? new Date(`${plannedDate}T00:00:00Z`) : null,
          scannedAt,
        };
        await tx.kdpFolderBook.upsert({
          where: { source_key: { source, key } },
          create: { source, key, ...values },
          update: values,
        });
      }
      if (!complete) return 0;
      const gone = await tx.kdpFolderBook.deleteMany({ where: { source, key: { notIn: keys } } });
      return gone.count;
    },
    { timeout: 30_000 },
  );
  revalidatePath(PATH);
  return ok({ saved: books.length, removed });
}

const overrideSchema = z.object({ id: idSchema, override: z.enum(FOLDER_OVERRIDES).nullable() });

const OVERRIDE_SUMMARY = {
  published: "segnato come pubblicato",
  unpublished: "segnato come non pubblicato",
  hidden: "nascosto da «Da pubblicare»",
} as const;

/** The user's word on a book; null goes back to the comparison with the Bookshelf. */
export async function setFolderBookOverride(input: unknown): Promise<ActionResult> {
  if (!(await isAuthenticated())) return fail(UNAUTHORIZED);
  const { data, error } = parse(overrideSchema, input);
  if (!data) return fail(error);
  const book = await db.kdpFolderBook.findUnique({ where: { id: data.id } });
  if (!book) return fail("Libro non trovato.");
  if (book.override === data.override) return ok(undefined);
  await db.kdpFolderBook.update({ where: { id: book.id }, data: { override: data.override } });
  await logActivity({
    kind: "kdp.folderBook",
    summary: `Libro ${q(book.title)} ${data.override ? OVERRIDE_SUMMARY[data.override] : "riportato allo stato automatico"}`,
    entityIds: [book.id],
    undo: [
      { op: "update", model: "kdpFolderBook", id: book.id, data: { override: book.override } },
    ],
  });
  revalidatePath(PATH);
  return ok(undefined);
}
