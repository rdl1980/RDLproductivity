import "server-only";

import type { KdpAccount } from "@/lib/kdp";
import {
  type FolderBookRow,
  folderBookRows,
  type FolderOverride,
  type FolderStage,
} from "@/lib/kdp-unpublished";
import { db } from "@/server/db";
import { parseFormats } from "@/server/queries/kdp-books";

/** Every book of the scanned folders, compared with the Bookshelf of all accounts. */
export async function getFolderBooks(): Promise<FolderBookRow[]> {
  const [books, shelf] = await Promise.all([
    db.kdpFolderBook.findMany({ omit: { createdAt: true, updatedAt: true } }),
    db.kdpBook.findMany({
      select: { id: true, account: true, title: true, formats: true, missingSince: true },
    }),
  ]);
  return folderBookRows(
    books.map((book) => ({
      ...book,
      account: book.account as KdpAccount | null,
      stage: book.stage as FolderStage,
      override: book.override as FolderOverride | null,
      plannedDate: book.plannedDate?.toISOString().slice(0, 10) ?? null,
      scannedAt: book.scannedAt.toISOString(),
    })),
    shelf.map((book) => ({
      ...book,
      account: book.account as KdpAccount,
      formats: parseFormats(book.formats),
      missingSince: book.missingSince?.toISOString() ?? null,
    })),
  );
}
