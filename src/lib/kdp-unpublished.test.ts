import { describe, expect, it } from "vitest";

import type { KdpBookFormat, KdpStatus } from "./kdp-books";
import {
  type FolderBook,
  folderBookRows,
  folderBookState,
  folderScanSchema,
  sameTitle,
  type ShelfBook,
  withOverride,
} from "./kdp-unpublished";

const format = (status: KdpStatus, asin: string | null = null): KdpBookFormat => ({
  format: "paperback",
  status,
  statusText: null,
  asin,
  price: null,
  url: null,
  market: null,
});
const shelf = (title: string, ...formats: KdpBookFormat[]): ShelfBook => ({
  id: title,
  account: "third",
  title,
  formats,
  missingSince: null,
});
const book = (title: string, over: Partial<FolderBook> = {}) => ({
  title,
  asins: [],
  online: false,
  override: null,
  ...over,
});

describe("sameTitle", () => {
  it("accepts the title alone or followed by a subtitle", () => {
    expect(sameTitle("Il faro", "Il Faro")).toBe(true);
    expect(sameTitle("Il faro", "Il faro: un giallo")).toBe(true);
    expect(sameTitle("Il faro", "Il faro | un giallo")).toBe(true);
    expect(sameTitle("Il faro", "Il faro – un giallo")).toBe(true);
    expect(sameTitle("Il faro: la notte", "Il faro: la notte. Dodici enigmi")).toBe(true);
  });

  it("tells volumes and longer titles apart", () => {
    expect(sameTitle("Il faro", "Il faro 2: il ritorno")).toBe(false);
    expect(sameTitle("Il faro", "Il faro per ragazzi")).toBe(false);
    expect(sameTitle("Il faro: la notte", "Il faro: il giorno")).toBe(false);
    expect(sameTitle("…", "Il faro")).toBe(false);
  });
});

describe("folderBookState", () => {
  it("is published when any format is live, on any account", () => {
    const state = folderBookState(book("Il faro"), [
      shelf("Il faro: un giallo", format("draft"), format("live")),
    ]);
    expect(state).toMatchObject({ state: "published", shelf: { account: "third" } });
  });

  it("stays unpublished with only a draft, and says so", () => {
    expect(folderBookState(book("Il faro"), [shelf("Il faro", format("draft"))])).toMatchObject({
      state: "unpublished",
      shelf: { status: "draft" },
    });
  });

  it("matches a renamed book by ASIN", () => {
    const books = [shelf("Altro titolo", format("live", "B0AAAAAAAA"))];
    expect(folderBookState(book("Il faro", { asins: ["B0AAAAAAAA"] }), books).state).toBe(
      "published",
    );
  });

  it("trusts the folder when the Bookshelf import is older", () => {
    expect(folderBookState(book("Il faro", { online: true }), [])).toEqual({
      state: "published",
      shelf: null,
    });
  });

  it("lets the user's word win", () => {
    const books = [shelf("Il faro", format("live"))];
    expect(folderBookState(book("Il faro", { override: "unpublished" }), books).state).toBe(
      "unpublished",
    );
    expect(folderBookState(book("Il faro", { override: "hidden" }), books).state).toBe("hidden");
  });
});

it("sorts planned dates first, then titles", () => {
  const row = (title: string, plannedDate: string | null) =>
    ({ ...book(title), plannedDate }) as FolderBook;
  const rows = folderBookRows([row("B", null), row("A", null), row("Z", "2027-02-01")], []);
  expect(rows.map((r) => r.title)).toEqual(["Z", "A", "B"]);
});

it("goes back to the automatic state when the override is removed", () => {
  const [row] = folderBookRows(
    [book("Il faro", { override: "hidden" }) as FolderBook],
    [shelf("Il faro", format("live"))],
  );
  expect(row.state).toBe("hidden");
  expect(withOverride(row, null).state).toBe("published");
  expect(withOverride(row, "unpublished").state).toBe("unpublished");
});

it("validates a scan", () => {
  const valid = { source: "S", books: [{ key: "a", title: "A", path: "a", stage: "idea" }] };
  expect(folderScanSchema.parse(valid)).toMatchObject({ complete: false });
  expect(
    folderScanSchema.safeParse({ ...valid, books: [{ ...valid.books[0], stage: "x" }] }).success,
  ).toBe(false);
});
