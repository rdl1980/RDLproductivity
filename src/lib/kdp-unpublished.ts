/**
 * Books found in the author's work folders, compared with the Bookshelf of
 * every account: what is not published yet. Pure functions only.
 */
import { z } from "zod";

import { KDP_ACCOUNT_VALUES, type KdpAccount } from "@/lib/kdp";
import { type KdpBookFormat, type KdpStatus, normalize } from "@/lib/kdp-books";

export const FOLDER_STAGES = [
  { value: "ready", label: "Pronti", hint: "Pacchetto finito: manca il caricamento su KDP." },
  { value: "working", label: "In lavorazione", hint: "Scrittura, revisione, interni o copertina." },
  { value: "idea", label: "Idee", hint: "Solo ricerca, concept o spunto." },
  { value: "stopped", label: "Fermati", hint: "Annullati o sospesi." },
] as const;
export type FolderStage = (typeof FOLDER_STAGES)[number]["value"];
const STAGE_VALUES = FOLDER_STAGES.map((s) => s.value) as [FolderStage, ...FolderStage[]];

export const FOLDER_OVERRIDES = ["published", "unpublished", "hidden"] as const;
export type FolderOverride = (typeof FOLDER_OVERRIDES)[number];

const text = (max: number) => z.string().trim().max(max);

export const folderBookSchema = z.object({
  key: text(300).min(1),
  title: text(300).min(1, "Il titolo non può essere vuoto."),
  path: text(500).min(1),
  market: text(10).nullish(),
  account: z.enum(KDP_ACCOUNT_VALUES).nullish(),
  penName: text(200).nullish(),
  stage: z.enum(STAGE_VALUES),
  phase: text(300).nullish(),
  plannedDate: z.iso.date("Data non valida.").nullish(),
  notes: text(1000).nullish(),
  asins: z
    .array(
      z
        .string()
        .trim()
        .regex(/^[A-Z0-9]{10}$/, "ASIN non valido."),
    )
    .max(10)
    .default([]),
  online: z.boolean().default(false),
});

export const folderScanSchema = z.object({
  source: text(100).min(1),
  books: z.array(folderBookSchema).min(1).max(500),
  /** The list is the whole source: books no longer in it are removed. */
  complete: z.boolean().default(false),
});

export type FolderBook = z.infer<typeof folderBookSchema> & {
  id: string;
  source: string;
  override: FolderOverride | null;
  scannedAt: string;
};

export type ShelfBook = {
  id: string;
  account: KdpAccount;
  title: string;
  formats: KdpBookFormat[];
  missingSince: string | null;
};

/**
 * Whether a Bookshelf title is this book: the same title, or the same title
 * followed by a subtitle. The subtitle must come after a separator, so that
 * "Title" does not match "Title 2" or "Title for Kids".
 */
export function sameTitle(folderTitle: string, shelfTitle: string): boolean {
  const wanted = normalize(folderTitle);
  if (!wanted) return false;
  if (normalize(shelfTitle) === wanted) return true;
  const separators = /\s*[:|(]\s*|\s+[-–—]\s*|\.\s+/g;
  for (const match of shelfTitle.matchAll(separators)) {
    if (normalize(shelfTitle.slice(0, match.index)) === wanted) return true;
  }
  return false;
}

/** On Amazon, or it was when the account's import last listed it. */
const isOnSale = (book: ShelfBook) => book.formats.some((f) => f.status === "live");

export type FolderBookState = {
  state: "unpublished" | "published" | "hidden";
  /** The Bookshelf book behind it, if any: also a draft or one in review. */
  shelf: { title: string; account: KdpAccount; status: KdpStatus; missing: boolean } | null;
};

export function folderBookState(
  book: Pick<FolderBook, "title" | "asins" | "online" | "override">,
  shelf: ShelfBook[],
): FolderBookState {
  const byAsin = shelf.filter((b) => b.formats.some((f) => f.asin && book.asins.includes(f.asin)));
  const candidates = byAsin.length ? byAsin : shelf.filter((b) => sameTitle(book.title, b.title));
  const match = candidates.find(isOnSale) ?? candidates[0];
  const onSale = match ? isOnSale(match) : false;
  const found = match
    ? {
        title: match.title,
        account: match.account,
        status: onSale ? ("live" as const) : (match.formats[0]?.status ?? "other"),
        missing: match.missingSince !== null,
      }
    : null;
  return { state: stateOf({ ...book, shelf: found }), shelf: found };
}

/** The user's word, else on sale for the Bookshelf or for the folder itself. */
function stateOf({
  override,
  online,
  shelf,
}: Pick<FolderBook, "override" | "online"> &
  Pick<FolderBookState, "shelf">): FolderBookState["state"] {
  return override ?? (shelf?.status === "live" || online ? "published" : "unpublished");
}

export type FolderBookRow = FolderBook & FolderBookState;

/** The row with another override, for optimistic updates. */
export function withOverride(row: FolderBookRow, override: FolderOverride | null): FolderBookRow {
  const next = { ...row, override };
  return { ...next, state: stateOf(next) };
}

/** Every scanned book with its state; planned dates first, then by title. */
export function folderBookRows(books: FolderBook[], shelf: ShelfBook[]): FolderBookRow[] {
  return books
    .map((book) => ({ ...book, ...folderBookState(book, shelf) }))
    .sort(
      (a, b) =>
        (a.plannedDate ?? "9999").localeCompare(b.plannedDate ?? "9999") ||
        a.title.localeCompare(b.title, "it"),
    );
}
