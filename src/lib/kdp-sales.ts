/**
 * KDP sales analytics: the import payload produced by the Reports collector,
 * and pure aggregation helpers used by the dashboard (client) and MCP (server).
 * Dates are calendar days "YYYY-MM-DD" in KDP's marketplace time, handled in UTC.
 */
import { z } from "zod";

import {
  inAccountScope,
  KDP_ACCOUNT_VALUES,
  type KdpAccount,
  type KdpAccountScope,
} from "@/lib/kdp";

// --- Sources (formats + KENP) --------------------------------------------------

export const SALE_SOURCES = ["ebook", "paperback", "hardcover", "kenp"] as const;
export type SaleSource = (typeof SALE_SOURCES)[number];

export const SOURCE_LABELS: Record<SaleSource, string> = {
  ebook: "eBook",
  paperback: "Cartaceo",
  hardcover: "Copertina rigida",
  kenp: "KENP (pagine lette)",
};

/** Categorical slot per source: fixed, so a filter never repaints the others. */
export const SOURCE_COLORS: Record<SaleSource, string> = {
  ebook: "var(--series-1)",
  paperback: "var(--series-2)",
  hardcover: "var(--series-3)",
  kenp: "var(--series-4)",
};

// --- Import payload ------------------------------------------------------------

const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Data non valida.");
/** KDP nets returns into the day they happen, so a count can be negative. */
const count = z.number().int().min(-10_000_000).max(10_000_000);
const money = z.number().min(-1_000_000).max(10_000_000);

/** [date, marketplace, titleKey, ebookUnits, paperbackUnits, hardcoverUnits, kenp,
 *  royalty, royaltyEbook, royaltyPaperback, royaltyHardcover, royaltyKenp] */
export const saleRowSchema = z.tuple([
  day,
  z.string().regex(/^Amazon\.[a-z.]{2,8}$/, "Marketplace non valido."),
  z.string().min(1).max(200),
  count,
  count,
  count,
  count,
  money,
  money,
  money,
  money,
  money,
]);

export const salesPayloadSchema = z
  .object({
    v: z.literal(1),
    kind: z.literal("sales"),
    currency: z.literal("EUR"),
    from: day,
    to: day,
    generatedAt: z.string().max(40).optional(),
    rows: z.array(saleRowSchema).max(200_000),
  })
  .refine((p) => p.from <= p.to, "Intervallo di date non valido.");

export type SalesPayload = z.infer<typeof salesPayloadSchema>;

/** Decodes the URL fragment: "gz.<base64url gzip JSON>" or plain base64url JSON. */
/** Decompressed size cap: far above years of rows, far below a gzip bomb. */
const MAX_DECODED_BYTES = 64 * 1024 * 1024;

export async function decodeSalesHash(hash: string): Promise<unknown> {
  const raw = hash.replace(/^#/, "");
  const gzip = raw.startsWith("gz.");
  const data = (gzip ? raw.slice(3) : raw).replace(/-/g, "+").replace(/_/g, "/");
  const bytes = Uint8Array.from(atob(data), (char) => char.charCodeAt(0));
  if (!gzip) return JSON.parse(new TextDecoder().decode(bytes));

  const reader = new Response(bytes).body!.pipeThrough(new DecompressionStream("gzip")).getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > MAX_DECODED_BYTES) {
      await reader.cancel();
      throw new Error("Payload too large");
    }
    chunks.push(value);
  }
  const all = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    all.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return JSON.parse(new TextDecoder().decode(all));
}

export async function encodeSalesHash(payload: unknown): Promise<string> {
  const stream = new Response(JSON.stringify(payload)).body!.pipeThrough(
    new CompressionStream("gzip"),
  );
  const bytes = new Uint8Array(await new Response(stream).arrayBuffer());
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return `gz.${btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "")}`;
}

/** "DIGITAL=B0A:PRINT=B0B:HARDCOVER=:" → the ASIN of each format. */
export function parseTitleKey(key: string): {
  ebook: string | null;
  paperback: string | null;
  hardcover: string | null;
} {
  const pick = (name: string) => new RegExp(`${name}=([A-Z0-9]{10})`).exec(key)?.[1] ?? null;
  return { ebook: pick("DIGITAL"), paperback: pick("PRINT"), hardcover: pick("HARDCOVER") };
}

export function marketplaceLabel(marketplace: string): string {
  return marketplace.replace(/^Amazon\./, "");
}

// --- Records and aggregation ----------------------------------------------------

/** One sales row as sent to the dashboard. `book` is the KdpBook id, or "key:<titleKey>". */
export type SaleRecord = {
  d: string;
  a: KdpAccount;
  m: string;
  book: string;
  eu: number;
  pu: number;
  hu: number;
  k: number;
  re: number;
  rp: number;
  rh: number;
  rk: number;
};

export type SaleBook = {
  key: string;
  title: string;
  account: KdpAccount;
  series: string | null;
  /** Pen name read from the Bookshelf; null when unknown. */
  author?: string | null;
  asins: string[];
  /** Set for title families no imported book owns ("key:" entries). */
  titleKey?: string;
  /** No book and no alias: shown as "Titolo non importato". */
  unresolved?: boolean;
  /** Position in its series (set by hand or read from the title). */
  volume?: number | null;
};

/** Title families without a book, per account. */
export function unresolvedCounts(books: SaleBook[]): Record<KdpAccount, number> {
  const counts = Object.fromEntries(KDP_ACCOUNT_VALUES.map((a) => [a, 0])) as Record<
    KdpAccount,
    number
  >;
  for (const book of books) if (book.unresolved) counts[book.account]++;
  return counts;
}

export type Sums = {
  royalty: number;
  units: number;
  kenp: number;
  bySource: Record<SaleSource, { royalty: number; units: number }>;
};

export function emptySums(): Sums {
  return {
    royalty: 0,
    units: 0,
    kenp: 0,
    bySource: {
      ebook: { royalty: 0, units: 0 },
      paperback: { royalty: 0, units: 0 },
      hardcover: { royalty: 0, units: 0 },
      kenp: { royalty: 0, units: 0 },
    },
  };
}

/** Adds a record to `sums`, counting only the selected sources. */
export function addRecord(sums: Sums, r: SaleRecord, sources: ReadonlySet<SaleSource>) {
  const parts: [SaleSource, number, number][] = [
    ["ebook", r.re, r.eu],
    ["paperback", r.rp, r.pu],
    ["hardcover", r.rh, r.hu],
    ["kenp", r.rk, 0],
  ];
  for (const [source, royalty, units] of parts) {
    if (!sources.has(source)) continue;
    sums.bySource[source].royalty += royalty;
    sums.bySource[source].units += units;
    sums.royalty += royalty;
    sums.units += units;
  }
  if (sources.has("kenp")) sums.kenp += r.k;
  return sums;
}

export function sumRecords(records: SaleRecord[], sources: ReadonlySet<SaleSource>): Sums {
  return records.reduce((sums, r) => addRecord(sums, r, sources), emptySums());
}

export type SalesFilter = {
  from: string;
  to: string;
  account: KdpAccountScope;
  markets: ReadonlySet<string>;
  book: string | null;
};

export function filterRecords(records: SaleRecord[], f: SalesFilter): SaleRecord[] {
  return records.filter(
    (r) =>
      r.d >= f.from &&
      r.d <= f.to &&
      inAccountScope(f.account, r.a) &&
      (f.markets.size === 0 || f.markets.has(r.m)) &&
      (f.book === null || r.book === f.book),
  );
}

// --- Dates -------------------------------------------------------------------------

const DAY = 24 * 60 * 60 * 1000;
const toDate = (key: string) => new Date(`${key}T00:00:00Z`);
const toKey = (date: Date) => date.toISOString().slice(0, 10);

export function addDays(key: string, days: number): string {
  return toKey(new Date(toDate(key).getTime() + days * DAY));
}

/** Months KDP may still revise: the incremental sync reads from the first of this many months back. */
export const SALES_SYNC_MONTHS = 3;

/**
 * First day the incremental sync reads for an account, or null to read
 * everything (no sales imported yet). Covers the last `SALES_SYNC_MONTHS`
 * months, and never leaves a gap after the last import.
 */
export function salesSyncFrom(lastImportTo: string | null, today: string): string | null {
  if (!lastImportTo) return null;
  const [y, m] = today.split("-").map(Number);
  const windowStart = new Date(Date.UTC(y, m - SALES_SYNC_MONTHS, 1)).toISOString().slice(0, 10);
  const lastMonthStart = `${lastImportTo.slice(0, 7)}-01`;
  return lastMonthStart < windowStart ? lastMonthStart : windowStart;
}

export function daysBetween(from: string, to: string): number {
  return Math.round((toDate(to).getTime() - toDate(from).getTime()) / DAY);
}

/**
 * Days of `from`–`to` that the reports cover: from the first reported day of
 * the account scope to the last one, so days KDP has not reported yet (today,
 * a late import) and days before the first report do not dilute a daily
 * average. Book and marketplace filters do not apply: a day without a sale of
 * one book is still a covered day.
 */
export function coveredDays(
  records: SaleRecord[],
  account: KdpAccountScope,
  from: string,
  to: string,
): number {
  let first = "";
  let last = "";
  for (const r of records) {
    if (!inAccountScope(account, r.a)) continue;
    if (first === "" || r.d < first) first = r.d;
    if (r.d <= to && r.d > last) last = r.d;
  }
  if (!first || !last) return 0;
  const start = first > from ? first : from;
  return last < start ? 0 : daysBetween(start, last) + 1;
}

/**
 * The same days of the previous month: "2026-10-27" → 1–27 September. Days the
 * previous month lacks are dropped ("2026-03-31" → 1–28 or 29 February).
 */
export function previousMonthToDate(today: string): { from: string; to: string } {
  const lastOfPrevious = addDays(`${today.slice(0, 7)}-01`, -1);
  const day = Math.min(Number(today.slice(8, 10)), Number(lastOfPrevious.slice(8, 10)));
  return {
    from: `${lastOfPrevious.slice(0, 7)}-01`,
    to: `${lastOfPrevious.slice(0, 7)}-${String(day).padStart(2, "0")}`,
  };
}

/** The equally long period just before [from, to]. */
export function previousPeriod(from: string, to: string): { from: string; to: string } {
  const length = daysBetween(from, to) + 1;
  return { from: addDays(from, -length), to: addDays(from, -1) };
}

// --- Periods ------------------------------------------------------------------------

/** Periods of the sales pages, in the order of the picker. */
export const SALES_PERIODS = [
  { value: "today", label: "Oggi" },
  { value: "mtd", label: "Mese corrente" },
  { value: "30d", label: "Ultimi 30 giorni" },
  { value: "90d", label: "Ultimi 90 giorni" },
  { value: "12m", label: "Ultimi 12 mesi" },
  { value: "ytd", label: "Anno in corso" },
  { value: "all", label: "Tutto lo storico" },
  { value: "custom", label: "Personalizzato" },
] as const;
export type SalesPeriod = (typeof SALES_PERIODS)[number]["value"];
export const SALES_PERIOD_VALUES = SALES_PERIODS.map((p) => p.value);

/**
 * Days of a period. `today` is the owner's calendar day (Europe/Rome), `first`
 * the first day with sales; a custom range is put in order.
 */
export function periodRange(
  state: { period: SalesPeriod; from: string; to: string },
  today: string,
  first: string,
): { from: string; to: string } {
  switch (state.period) {
    case "today":
      return { from: today, to: today };
    case "mtd":
      return { from: `${today.slice(0, 7)}-01`, to: today };
    case "30d":
      return { from: addDays(today, -29), to: today };
    case "90d":
      return { from: addDays(today, -89), to: today };
    case "12m":
      return { from: addDays(today, -364), to: today };
    case "ytd":
      return { from: `${today.slice(0, 4)}-01-01`, to: today };
    case "all":
      return { from: first, to: today };
    case "custom":
      return state.from <= state.to
        ? { from: state.from, to: state.to }
        : { from: state.to, to: state.from };
  }
}

/**
 * The period the deltas compare with: the same days of the previous month for
 * the month to date, otherwise the equally long period just before (yesterday
 * for today).
 */
export function comparisonRange(
  period: SalesPeriod,
  range: { from: string; to: string },
  today: string,
): { from: string; to: string } {
  return period === "mtd" ? previousMonthToDate(today) : previousPeriod(range.from, range.to);
}

// --- Negative movements (returns) ---------------------------------------------------

const AMOUNTS = ["eu", "pu", "hu", "k", "re", "rp", "rh", "rk"] as const;

/** True when the row holds a return: some units, pages or royalty below zero. */
export function isNegativeMovement(r: SaleRecord): boolean {
  return AMOUNTS.some((field) => r[field] < 0);
}

/**
 * Only the negative movements, as positive amounts: each row keeps the units,
 * pages and royalty that went below zero (copies returned, pages taken back,
 * royalty lost) and drops what was sold, so totals, charts and tables read
 * "how much was lost". KDP nets a return into the day it happens, so a row
 * mixing a sale of one format with a return of another keeps the return only.
 * Rows without anything negative are dropped.
 */
export function negativeMovements(records: SaleRecord[]): SaleRecord[] {
  const out: SaleRecord[] = [];
  for (const r of records) {
    if (!isNegativeMovement(r)) continue;
    const lost = { ...r };
    for (const field of AMOUNTS) lost[field] = r[field] < 0 ? -r[field] : 0;
    out.push(lost);
  }
  return out;
}

export const GRANULARITIES = [
  { value: "day", label: "Giorno" },
  { value: "week", label: "Settimana" },
  { value: "month", label: "Mese" },
] as const;
export type Granularity = (typeof GRANULARITIES)[number]["value"];

export function autoGranularity(from: string, to: string): Granularity {
  const days = daysBetween(from, to) + 1;
  return days <= 62 ? "day" : days <= 370 ? "week" : "month";
}

/** First day of the bucket containing `key` (weeks start on Monday). */
export function bucketStart(key: string, granularity: Granularity): string {
  if (granularity === "day") return key;
  if (granularity === "month") return `${key.slice(0, 7)}-01`;
  const date = toDate(key);
  return addDays(key, -((date.getUTCDay() + 6) % 7));
}

export function nextBucket(start: string, granularity: Granularity): string {
  if (granularity === "day") return addDays(start, 1);
  if (granularity === "week") return addDays(start, 7);
  const date = toDate(start);
  return toKey(new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 1)));
}

export type Bucket = { start: string; sums: Sums };

/** Every bucket from `from` to `to`, empty ones included, in order. */
export function timeSeries(
  records: SaleRecord[],
  from: string,
  to: string,
  granularity: Granularity,
  sources: ReadonlySet<SaleSource>,
): Bucket[] {
  const buckets = new Map<string, Sums>();
  for (let start = bucketStart(from, granularity); start <= to;) {
    buckets.set(start, emptySums());
    start = nextBucket(start, granularity);
  }
  for (const r of records) {
    const sums = buckets.get(bucketStart(r.d, granularity));
    if (sums) addRecord(sums, r, sources);
  }
  return [...buckets].map(([start, sums]) => ({ start, sums }));
}

export function groupSums<K extends string>(
  records: SaleRecord[],
  key: (r: SaleRecord) => K,
  sources: ReadonlySet<SaleSource>,
): Map<K, Sums> {
  const groups = new Map<K, Sums>();
  for (const r of records) {
    const k = key(r);
    const sums = groups.get(k) ?? emptySums();
    groups.set(k, addRecord(sums, r, sources));
  }
  return groups;
}

/** Average royalty per weekday (Monday first) over the days of the period. */
export function weekdayAverages(
  records: SaleRecord[],
  from: string,
  to: string,
  sources: ReadonlySet<SaleSource>,
): number[] {
  const totals = Array<number>(7).fill(0);
  const days = Array<number>(7).fill(0);
  for (let key = from; key <= to; key = addDays(key, 1)) {
    days[(toDate(key).getUTCDay() + 6) % 7]++;
  }
  for (const r of records) {
    totals[(toDate(r.d).getUTCDay() + 6) % 7] += sumRecords([r], sources).royalty;
  }
  return totals.map((total, i) => (days[i] ? total / days[i] : 0));
}

/**
 * Cumulative units of each book from its first sale (day 0) to `days`, over
 * all of its history: the launch curve.
 */
export function launchCurve(
  records: SaleRecord[],
  book: string,
  days: number,
  sources: ReadonlySet<SaleSource>,
): number[] {
  const own = records.filter((r) => r.book === book && sumRecords([r], sources).units > 0);
  if (own.length === 0) return [];
  const first = own.reduce((min, r) => (r.d < min ? r.d : min), own[0].d);
  const perDay = Array<number>(days + 1).fill(0);
  for (const r of own) {
    const offset = daysBetween(first, r.d);
    if (offset <= days) perDay[offset] += sumRecords([r], sources).units;
  }
  let total = 0;
  return perDay.map((units) => (total += units));
}

/** Percentage change, or null when there is no base to compare with. */
export function change(current: number, previous: number): number | null {
  if (previous === 0) return current === 0 ? 0 : null;
  return ((current - previous) / Math.abs(previous)) * 100;
}

// --- Formatting -------------------------------------------------------------------

// Thousands separator always on: by default Italian leaves 4-digit numbers ungrouped in
// recent CLDR (browsers) but not in older ones (the server), and the page would not hydrate.
const euro = new Intl.NumberFormat("it-IT", {
  style: "currency",
  currency: "EUR",
  useGrouping: "always",
});
const integer = new Intl.NumberFormat("it-IT", { useGrouping: "always" });
const decimal = new Intl.NumberFormat("it-IT", { maximumFractionDigits: 1, useGrouping: "always" });

/**
 * Short numbers for chart axes ("1,2 mila", "3 Mln"), built by hand: the Intl
 * compact notation differs between the server's and the browser's ICU data.
 */
function shortNumber(value: number): string {
  const abs = Math.abs(value);
  if (abs >= 1_000_000) return `${decimal.format(value / 1_000_000)} Mln`;
  if (abs >= 10_000) return `${decimal.format(value / 1000)} mila`;
  return integer.format(Math.round(value));
}

export const formatEuro = (value: number) => euro.format(value);
export const formatEuroCompact = (value: number) =>
  Math.abs(value) < 1000 ? euro.format(value) : `${shortNumber(value)} €`;
export const formatInt = (value: number) => integer.format(Math.round(value));
export const formatCompact = (value: number) => shortNumber(value);

const dayLabel = new Intl.DateTimeFormat("it-IT", {
  day: "numeric",
  month: "short",
  timeZone: "UTC",
});
const monthLabel = new Intl.DateTimeFormat("it-IT", {
  month: "short",
  year: "2-digit",
  timeZone: "UTC",
});

export function bucketLabel(start: string, granularity: Granularity): string {
  const date = toDate(start);
  return granularity === "month" ? monthLabel.format(date) : dayLabel.format(date);
}

/** Label of the books whose pen name is not known yet. */
export const NO_PEN_NAME = "Pen name non letto";
/** Label grouping the smaller pen names when there are too many to tell apart. */
export const OTHER_PEN_NAMES = "Altri pen name";

/**
 * Sales split by pen name: the groups, largest royalty first (at most
 * `limit` named ones, the rest summed in "Altri pen name", unknown last),
 * and per bucket the sums of each group in that order.
 */
export function penNameSeries(
  records: SaleRecord[],
  penName: (book: string) => string | null | undefined,
  from: string,
  to: string,
  granularity: Granularity,
  sources: ReadonlySet<SaleSource>,
  limit = 4,
): { groups: { name: string; sums: Sums }[]; buckets: { start: string; sums: Sums[] }[] } {
  const totals = groupSums(records, (r) => penName(r.book) || NO_PEN_NAME, sources);
  const named = [...totals].filter(([name]) => name !== NO_PEN_NAME);
  named.sort((a, b) => b[1].royalty - a[1].royalty);
  const kept = named.length > limit ? named.slice(0, limit - 1) : named;
  const groupOf = new Map<string, string>(kept.map(([name]) => [name, name]));
  const names = kept.map(([name]) => name);
  if (named.length > kept.length) names.push(OTHER_PEN_NAMES);
  if (totals.has(NO_PEN_NAME)) names.push(NO_PEN_NAME);
  const key = (r: SaleRecord) => {
    const name = penName(r.book) || NO_PEN_NAME;
    return name === NO_PEN_NAME ? name : (groupOf.get(name) ?? OTHER_PEN_NAMES);
  };
  const grouped = groupSums(records, key, sources);
  const buckets = new Map<string, Map<string, SaleRecord[]>>();
  for (let start = bucketStart(from, granularity); start <= to;) {
    buckets.set(start, new Map());
    start = nextBucket(start, granularity);
  }
  for (const r of records) {
    const bucket = buckets.get(bucketStart(r.d, granularity));
    if (!bucket) continue;
    const list = bucket.get(key(r)) ?? [];
    list.push(r);
    bucket.set(key(r), list);
  }
  return {
    groups: names.map((name) => ({ name, sums: grouped.get(name) ?? emptySums() })),
    buckets: [...buckets].map(([start, byName]) => ({
      start,
      sums: names.map((name) => sumRecords(byName.get(name) ?? [], sources)),
    })),
  };
}

// --- Shares (pie charts) ------------------------------------------------------------

export type SalesMetric = "royalty" | "units" | "kenp";

/** The value of `sums` in the chosen measure. */
export function metricOf(sums: Sums, metric: SalesMetric): number {
  return metric === "royalty" ? sums.royalty : metric === "units" ? sums.units : sums.kenp;
}

/**
 * One slice of a pie. `value` is the real (net) amount, possibly negative for
 * returns; `share` is the fraction of the pie, computed on the positive values
 * only: a net negative slice is drawn as zero (`share` 0, `negative` true).
 */
export type Share = { key: string; value: number; share: number; negative: boolean };

/** Label of the slice that sums the books past the top ones. */
export const OTHER_BOOKS = "Altri";
export const OTHER_BOOKS_KEY = "__others__";

function toShares(entries: [string, number][]): { slices: Share[]; total: number } {
  const total = entries.reduce((sum, [, v]) => sum + Math.max(0, v), 0);
  return {
    total,
    slices: entries.map(([key, value]) => ({
      key,
      value,
      share: total > 0 ? Math.max(0, value) / total : 0,
      negative: value < 0,
    })),
  };
}

/**
 * The `limit` best books in the measure, plus "Altri" with the positive
 * values of the rest (left out when nothing is left). Books with a net value
 * of zero or below never enter the top: a return does not make a best seller.
 * `negativeRest` sums the books whose net value is below zero, so the legend
 * can say what the pie leaves out.
 */
export function topBookShares(
  records: SaleRecord[],
  sources: ReadonlySet<SaleSource>,
  metric: SalesMetric,
  limit = 5,
): { slices: Share[]; total: number; negativeRest: number } {
  const values = [...groupSums(records, (r) => r.book, sources)].map(
    ([key, sums]) => [key, metricOf(sums, metric)] as [string, number],
  );
  // Ties keep a stable order by key, so the pie does not shuffle between renders.
  values.sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  const top = values.slice(0, limit).filter(([, v]) => v > 0);
  const rest = values.slice(top.length);
  const others = rest.reduce((sum, [, v]) => sum + Math.max(0, v), 0);
  const negativeRest = values.reduce((sum, [, v]) => sum + Math.min(0, v), 0);
  const entries: [string, number][] = others > 0 ? [...top, [OTHER_BOOKS_KEY, others]] : top;
  return { ...toShares(entries), negativeRest };
}

/**
 * The selected sources that the measure can split: every source for royalty,
 * the three formats for copies (KENP has no copies), KENP alone for pages.
 */
export function metricSources(sources: ReadonlySet<SaleSource>, metric: SalesMetric): SaleSource[] {
  const allowed: readonly SaleSource[] =
    metric === "royalty"
      ? SALE_SOURCES
      : metric === "units"
        ? ["ebook", "paperback", "hardcover"]
        : ["kenp"];
  return allowed.filter((s) => sources.has(s));
}

/** Split of `sums` by source in the measure, in the fixed source order. */
export function sourceShares(
  sums: Sums,
  sources: ReadonlySet<SaleSource>,
  metric: SalesMetric,
): { slices: Share[]; total: number } {
  return toShares(
    metricSources(sources, metric).map((s) => [
      s,
      metric === "royalty"
        ? sums.bySource[s].royalty
        : metric === "units"
          ? sums.bySource[s].units
          : sums.kenp,
    ]),
  );
}
