"use client";

import {
  ArrowDownRightIcon,
  ArrowUpRightIcon,
  MegaphoneIcon,
  TrendingUpIcon,
  UploadIcon,
  XIcon,
} from "lucide-react";
import { useMemo, useState } from "react";
import { toast } from "sonner";

import { BarList } from "@/components/stats/bar-list";
import { KdpTabs } from "@/components/kdp/kdp-tabs";
import { BookmarkletStep } from "@/components/kdp/bookmarklet-step";
import { ExtensionSync } from "@/components/kdp/extension-sync";
import { LocalDateTime } from "@/components/local-date-time";
import { PageHeader } from "@/components/page-header";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import Link from "next/link";

import {
  accountLabel,
  inAccountScope,
  KDP_ACCOUNT_VALUES,
  KDP_ACCOUNTS,
  KDP_CORE_LABEL,
  type KdpAccount,
  type KdpAccountScope,
} from "@/lib/kdp";
import { type AdRecord, acos, sumAds } from "@/lib/kdp-ads";
import { daysSince, SALES_STALE_DAYS } from "@/lib/kdp-freshness";
import { type PriceChange, priceImpacts } from "@/lib/kdp-prices";
import { readThrough } from "@/lib/kdp-series";
import { FORMAT_LABELS } from "@/lib/kdp-books";
import { salesBookmarkletHref, salesCollectorSource } from "@/lib/kdp-sales-collector";
import {
  addDays,
  autoGranularity,
  bucketLabel,
  change,
  comparisonRange,
  coveredDays,
  daysBetween,
  emptySums,
  filterRecords,
  formatCompact,
  formatEuro,
  formatEuroCompact,
  formatInt,
  GRANULARITIES,
  type Granularity,
  groupSums,
  launchCurve,
  marketplaceLabel,
  negativeMovements,
  nextBucket,
  OTHER_BOOKS,
  OTHER_BOOKS_KEY,
  periodRange,
  SALE_SOURCES,
  SALES_PERIODS,
  type SalesPeriod,
  type SaleBook,
  type SaleRecord,
  type SaleSource,
  type Sums,
  SOURCE_COLORS,
  SOURCE_LABELS,
  sourceShares,
  sumRecords,
  timeSeries,
  topBookShares,
  unresolvedCounts,
  weekdayAverages,
} from "@/lib/kdp-sales";
import { forecastMonth } from "@/lib/kdp-forecast";
import { cn } from "@/lib/utils";
import type { KdpGoals } from "@/server/queries/kdp-goals";
import type { CatalogBook, SalesImportInfo } from "@/server/queries/kdp-sales";

import {
  AreaLine,
  Donut,
  type HeatCell,
  Heatmap,
  Legend,
  MultiLine,
  type Series,
  Sparkline,
  StackedColumns,
} from "./charts";
import { GoalTile } from "./goal-tile";
import { TitleAliasDialog } from "./title-alias-dialog";

const dayMonthLabel = (day: string) =>
  new Intl.DateTimeFormat("it-IT", { day: "numeric", month: "short", timeZone: "UTC" }).format(
    new Date(`${day}T00:00:00Z`),
  );

type BookColumn =
  | "title"
  | "ebook"
  | "paperback"
  | "hardcover"
  | "kenp"
  | "royalty"
  | "ads"
  | "net"
  | "first"
  | "last";
type BookSort = { column: BookColumn; desc: boolean };

/** Column header of the books table: a click sorts by it, a second click reverses. */
function SortHeader({
  sort,
  onSort,
  column,
  label,
  right,
}: {
  sort: BookSort;
  onSort: (sort: BookSort) => void;
  column: BookColumn;
  label: string;
  right?: boolean;
}) {
  const active = sort.column === column;
  return (
    <th
      className={cn("py-2 pr-3 font-medium", right && "text-right")}
      aria-sort={active ? (sort.desc ? "descending" : "ascending") : "none"}
    >
      <button
        type="button"
        onClick={() =>
          // Text and dates start ascending, numbers descending.
          onSort({
            column,
            desc: active ? !sort.desc : column !== "title" && column !== "first",
          })
        }
        className={cn(
          "inline-flex items-center gap-0.5 hover:text-foreground",
          active && "text-foreground",
        )}
      >
        {label}
        <span aria-hidden className="w-2.5">
          {active ? (sort.desc ? "↓" : "↑") : ""}
        </span>
      </button>
    </th>
  );
}

export const PERIODS = SALES_PERIODS;
export type Period = SalesPeriod;
export { periodRange };

export const METRICS = [
  { value: "royalty", label: "Royalty" },
  { value: "units", label: "Copie" },
  { value: "kenp", label: "Pagine KENP" },
] as const;
export type Metric = (typeof METRICS)[number]["value"];

export type SalesState = {
  period: Period;
  from: string;
  to: string;
  account: KdpAccountScope;
  markets: string[];
  sources: SaleSource[];
  book: string | null;
  granularity: Granularity | "auto";
  metric: Metric;
  /** Only the negative movements (returns), as amounts lost. */
  negative: boolean;
};

type Props = {
  records: SaleRecord[];
  books: SaleBook[];
  catalog: CatalogBook[];
  imports: Partial<Record<KdpAccount, SalesImportInfo>>;
  booksImportedAt: Partial<Record<KdpAccount, string>>;
  goals: KdpGoals;
  monthToDate: Record<KdpAccount, number>;
  ads: AdRecord[];
  prices: PriceChange[];
  today: string;
  initial: SalesState;
  origin: string;
};

/** Filters live in the URL (replaceState): reload and share keep the view. */
function writeUrl(state: SalesState) {
  const params = new URLSearchParams();
  if (state.period !== "90d") params.set("period", state.period);
  if (state.period === "custom") {
    params.set("from", state.from);
    params.set("to", state.to);
  }
  if (state.account !== "core") params.set("account", state.account);
  if (state.markets.length) params.set("markets", state.markets.join(","));
  if (state.sources.length !== SALE_SOURCES.length) params.set("sources", state.sources.join(","));
  if (state.book) params.set("book", state.book);
  if (state.granularity !== "auto") params.set("gran", state.granularity);
  if (state.metric !== "royalty") params.set("metric", state.metric);
  if (state.negative) params.set("neg", "1");
  const query = params.toString();
  window.history.replaceState(null, "", query ? `?${query}` : window.location.pathname);
}

export function SalesView({
  records,
  books,
  catalog,
  imports,
  booksImportedAt,
  goals,
  monthToDate,
  ads,
  prices,
  today,
  initial,
  origin,
}: Props) {
  // A link to a book nobody knows (deleted, or from another database) would filter everything out.
  const [state, setState] = useState(() =>
    initial.book === null ||
    books.some((b) => b.key === initial.book) ||
    catalog.some((c) => c.id === initial.book)
      ? initial
      : { ...initial, book: null },
  );
  const [syncOpen, setSyncOpen] = useState(false);
  const [aliasing, setAliasing] = useState<SaleBook | null>(null);
  // Books table narrowed to the title families without a book (from the banner).
  const [onlyUnresolved, setOnlyUnresolved] = useState(false);
  const [bookSort, setBookSort] = useState<BookSort>({ column: "royalty", desc: true });
  // The URL is written outside the state updater: the router must not update during render.
  const update = (patch: Partial<SalesState>) => {
    const next = { ...state, ...patch };
    setState(next);
    writeUrl(next);
  };

  const bookTitles = useMemo(() => new Map(books.map((b) => [b.key, b])), [books]);
  const first = records.length ? records[0].d : today;
  const range = periodRange(state, today, first);
  const granularity =
    state.granularity === "auto" ? autoGranularity(range.from, range.to) : state.granularity;
  const sources = useMemo(() => new Set(state.sources), [state.sources]);
  const marketsAll = useMemo(() => [...new Set(records.map((r) => r.m))].sort(), [records]);

  const base = { account: state.account, markets: new Set(state.markets), book: state.book };
  // "Solo resi": every total, chart and table reads the amounts lost instead of the sales.
  const negative = state.negative;
  const shown = useMemo(
    () => (negative ? negativeMovements(records) : records),
    [records, negative],
  );
  const current = useMemo(
    () => filterRecords(shown, { ...base, ...range }),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `base` is rebuilt from these fields
    [shown, range.from, range.to, state.account, state.markets, state.book],
  );
  // Month to date compares with the same days of the previous month, today with yesterday.
  const prevRange = comparisonRange(state.period, range, today);
  const previous = useMemo(
    () => filterRecords(shown, { ...base, ...prevRange }),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- as above
    [shown, prevRange.from, prevRange.to, state.account, state.markets, state.book],
  );
  const oneDay = range.from === range.to;
  const compareLabel = state.period === "today" ? "vs ieri" : "vs periodo precedente";
  const totals = sumRecords(current, sources);
  const prevTotals = sumRecords(previous, sources);
  // Daily average over the days the reports cover, not the ones KDP has yet to send.
  const days = coveredDays(records, state.account, range.from, range.to);
  // Last day KDP has reported for the account scope: today's report comes hours late.
  const lastDataDay = useMemo(() => {
    let last = "";
    for (const r of records) if (inAccountScope(state.account, r.a) && r.d > last) last = r.d;
    return last || null;
  }, [records, state.account]);
  // Marketplace where each book sold most: the Amazon site to look an ASIN up on.
  const topMarket = useMemo(() => {
    const units = new Map<string, Map<string, number>>();
    for (const r of records) {
      const byMarket = units.get(r.book) ?? new Map<string, number>();
      byMarket.set(r.m, (byMarket.get(r.m) ?? 0) + r.eu + r.pu + r.hu + r.k);
      units.set(r.book, byMarket);
    }
    const top = new Map<string, string>();
    for (const [book, byMarket] of units) {
      const best = [...byMarket].sort((a, b) => b[1] - a[1])[0];
      if (best) top.set(book, best[0].toLowerCase());
    }
    return top;
  }, [records]);

  // Month forecast: the filters apply, the period does not (it always reads
  // the current month and the three before it).
  const forecastFrom = addDays(today, -140);
  const forecast = useMemo(
    () =>
      forecastMonth(
        filterRecords(records, { ...base, from: forecastFrom, to: today }),
        sources,
        today,
      ),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- as above
    [records, forecastFrom, today, sources, state.account, state.markets, state.book],
  );
  const forecastByAccount = useMemo(
    () =>
      Object.fromEntries(
        KDP_ACCOUNT_VALUES.map((account) => [
          account,
          forecastMonth(
            filterRecords(records, {
              account,
              markets: new Set(),
              book: null,
              from: forecastFrom,
              to: today,
            }),
            new Set(SALE_SOURCES),
            today,
          ).forecast,
        ]),
      ) as Record<KdpAccount, number>,
    [records, forecastFrom, today],
  );
  const lastMonth = forecast.history.at(-1) ?? null;
  const historyMean = forecast.history.length
    ? forecast.history.reduce((sum, h) => sum + h.royalty, 0) / forecast.history.length
    : null;
  const forecastNote = [
    `Finora ${formatEuro(forecast.monthToDate)}${
      forecast.dataThrough && forecast.dataThrough < today
        ? ` (dati al ${dayMonthLabel(forecast.dataThrough)})`
        : ""
    }`,
    forecast.pace !== null ? `ritmo ${formatEuro(forecast.pace)}` : null,
    historyMean !== null
      ? `ultimi ${forecast.history.length} mesi ${formatEuro(historyMean)}${
          forecast.trendPercent !== null
            ? `, trend ${forecast.trendPercent >= 0 ? "+" : "−"}${Math.abs(
                Math.round(forecast.trendPercent),
              )}%/mese`
            : ""
        }`
      : "nessun mese precedente",
  ]
    .filter(Boolean)
    .join(" · ");
  const adFilter = (r: AdRecord, from: string, to: string) =>
    r.d >= from &&
    r.d <= to &&
    inAccountScope(state.account, r.a) &&
    (state.book === null || r.book === state.book);
  const adsCurrent = ads.filter((r) => adFilter(r, range.from, range.to));
  const adsPrevious = ads.filter((r) => adFilter(r, prevRange.from, prevRange.to));
  const adTotals = sumAds(adsCurrent);
  const adPrevTotals = sumAds(adsPrevious);
  // Ads are spending, not a sale or a return: they stay out of the returns view.
  const hasAds = ads.length > 0 && !negative;
  const series = timeSeries(current, range.from, range.to, granularity, sources);

  if (records.length === 0) {
    return (
      <main className="mx-auto flex w-full max-w-7xl flex-col gap-5 p-4 sm:p-6">
        <Header onSync={() => setSyncOpen(true)} />
        <div className="rounded-xl border border-dashed p-8 text-center text-sm text-muted-foreground">
          Nessuna vendita importata. Usa <strong>Aggiorna dati</strong> dalla pagina Report di KDP.
        </div>
        <SyncDialog open={syncOpen} onOpenChange={setSyncOpen} origin={origin} />
      </main>
    );
  }

  // --- Derived datasets ---------------------------------------------------------
  const firstSale = new Map<string, string>();
  for (const r of records) if (!firstSale.has(r.book)) firstSale.set(r.book, r.d);
  // Last day with copies or pages read: a return alone is not a sale.
  const lastSale = new Map<string, string>();
  for (const r of records) if (r.eu + r.pu + r.hu > 0 || r.k > 0) lastSale.set(r.book, r.d);
  const dayLabel = (day: string | undefined) =>
    day ? `${bucketLabel(day, "day")} ${day.slice(0, 4)}` : "–";
  const sourceSeries = (list: SaleSource[]): Series[] =>
    list
      .filter((s) => sources.has(s))
      .map((s) => ({ key: s, label: SOURCE_LABELS[s], color: SOURCE_COLORS[s] }));
  const unitSources = sourceSeries(["ebook", "paperback", "hardcover"]);
  const royaltySources = sourceSeries([...SALE_SOURCES]);
  const trendSeries: Series[] =
    state.metric === "royalty"
      ? royaltySources
      : state.metric === "units"
        ? unitSources
        : [{ key: "kenp", label: SOURCE_LABELS.kenp, color: SOURCE_COLORS.kenp }];
  const valueOf = (sums: (typeof series)[number]["sums"], key: string) =>
    state.metric === "royalty"
      ? sums.bySource[key as SaleSource].royalty
      : state.metric === "units"
        ? sums.bySource[key as SaleSource].units
        : sums.kenp;
  const metricFormat = state.metric === "royalty" ? formatEuro : formatInt;
  const metricAxis = state.metric === "royalty" ? formatEuroCompact : formatCompact;
  const detail = (start: string) =>
    granularity === "day"
      ? bucketLabel(start, "day")
      : granularity === "week"
        ? `Settimana dal ${bucketLabel(start, "day")}`
        : bucketLabel(start, "month");

  let running = 0;
  const cumulative = series.map((b) => ({
    label: bucketLabel(b.start, granularity),
    detail: `Fino a ${detail(b.start).toLowerCase()}`,
    value: (running += b.sums.royalty),
  }));

  const adSeries = series.map((b) => {
    const next = nextBucket(b.start, granularity);
    return {
      start: b.start,
      spend: adsCurrent
        .filter((r) => r.d >= b.start && r.d < next)
        .reduce((sum, r) => sum + r.spend, 0),
    };
  });
  const adTrendSeries: Series[] = [
    { key: "royalty", label: "Royalty", color: "var(--series-1)" },
    { key: "spend", label: "Spesa Ads", color: "var(--series-2)" },
  ];

  const byMarket = [...groupSums(current, (r) => r.m, sources)].sort(
    (a, b) => b[1].royalty - a[1].royalty,
  );
  const adSpendByBook = new Map<string, number>();
  for (const ad of adsCurrent)
    adSpendByBook.set(ad.book, (adSpendByBook.get(ad.book) ?? 0) + ad.spend);
  const bookSums = groupSums(current, (r) => r.book, sources);
  // Books advertised but unsold in the period still belong in the table.
  for (const key of adSpendByBook.keys()) if (!bookSums.has(key)) bookSums.set(key, emptySums());
  const byBook = [...bookSums].sort((a, b) => b[1].royalty - a[1].royalty);
  const bookValue = (key: string, sums: Sums, column: BookColumn): number | string => {
    switch (column) {
      case "title":
        return bookTitles.get(key)?.title ?? key;
      case "ebook":
      case "paperback":
      case "hardcover":
        return sums.bySource[column].units;
      case "kenp":
        return sums.kenp;
      case "royalty":
        return sums.royalty;
      case "ads":
        return adSpendByBook.get(key) ?? 0;
      case "net":
        return sums.royalty - (adSpendByBook.get(key) ?? 0);
      case "first":
        // Books without a first sale go last either way.
        return firstSale.get(key) ?? (bookSort.desc ? "" : "9999");
      case "last":
        return lastSale.get(key) ?? (bookSort.desc ? "" : "9999");
    }
  };
  const sortBooks = (rows: [string, Sums][]) =>
    [...rows].sort((a, b) => {
      const [x, y] = [
        bookValue(a[0], a[1], bookSort.column),
        bookValue(b[0], b[1], bookSort.column),
      ];
      const order =
        typeof x === "number" && typeof y === "number"
          ? x - y
          : String(x).localeCompare(String(y), "it", { sensitivity: "base" });
      // Ties keep the royalty order.
      return (bookSort.desc ? -order : order) || b[1].royalty - a[1].royalty;
    });
  const bySeries = [
    ...groupSums(current, (r) => bookTitles.get(r.book)?.series ?? "Senza collana", sources),
  ].sort((a, b) => b[1].royalty - a[1].royalty);
  const unitsByBook = new Map([...bookSums].map(([key, sums]) => [key, sums.units]));
  const seriesReports = readThrough(
    books.map((b) => ({ ...b, volume: b.volume ?? null })),
    unitsByBook,
  );
  const impacts = state.book ? priceImpacts(records, prices, state.book) : [];
  const weekdays = weekdayAverages(current, range.from, range.to, sources);
  const sparkBuckets = series.slice(-12);
  const bookTrend = (book: string) => {
    const own = current.filter((r) => r.book === book);
    const s = timeSeries(own, sparkBuckets[0]?.start ?? range.from, range.to, granularity, sources);
    return s.map((b) => b.sums.royalty);
  };

  // Heatmap: the last 26 weeks of the period, by day.
  const heatEnd = range.to;
  const heatStart = addDays(heatEnd, -(26 * 7 - 1));
  const daily = new Map(
    timeSeries(
      filterRecords(shown, { ...base, from: heatStart, to: heatEnd }),
      heatStart,
      heatEnd,
      "day",
      sources,
    ).map((b) => [b.start, b.sums.royalty]),
  );
  const heatWeeks: HeatCell[][] = [];
  const firstMonday = addDays(
    heatStart,
    -((new Date(`${heatStart}T00:00:00Z`).getUTCDay() + 6) % 7),
  );
  for (let w = firstMonday; w <= heatEnd; w = addDays(w, 7)) {
    heatWeeks.push(
      Array.from({ length: 7 }, (_, d) => {
        const key = addDays(w, d);
        return {
          key,
          detail: bucketLabel(key, "day"),
          value: daily.get(key) ?? 0,
          empty: key < heatStart || key > heatEnd,
        };
      }),
    );
  }

  // Launch curves: the three best sellers of the period, 90 days from their first sale.
  const launchBooks = [...groupSums(current, (r) => r.book, sources)]
    .sort((a, b) => b[1].units - a[1].units)
    .slice(0, 3)
    .filter(([, s]) => s.units > 0)
    .map(([key]) => key);
  const LAUNCH_DAYS = 90;
  // Each curve stops today: a book out for 20 days has 21 points.
  const launchValues = launchBooks.map((key) => {
    const curve = launchCurve(records, key, LAUNCH_DAYS, sources);
    const age = firstSale.has(key) ? daysBetween(firstSale.get(key)!, today) : LAUNCH_DAYS;
    return curve.slice(0, Math.min(LAUNCH_DAYS, age) + 1);
  });
  const launchSeries: Series[] = launchBooks.map((key, i) => ({
    key,
    label: bookTitles.get(key)?.title ?? key,
    color: `var(--series-${i + 1})`,
  }));

  // Pies: top 5 books and the split by format, in the chosen measure.
  const metricLabel = METRICS.find((m) => m.value === state.metric)!.label;
  const topBooks = topBookShares(current, sources, state.metric);
  const topSlices = topBooks.slices.map((s, i) => ({
    ...s,
    label: s.key === OTHER_BOOKS_KEY ? OTHER_BOOKS : (bookTitles.get(s.key)?.title ?? s.key),
    color: s.key === OTHER_BOOKS_KEY ? "var(--series-other)" : `var(--series-${i + 1})`,
  }));
  const formatShares = sourceShares(totals, sources, state.metric);
  const formatSlices = formatShares.slices.map((s) => ({
    ...s,
    label: SOURCE_LABELS[s.key as SaleSource],
    color: SOURCE_COLORS[s.key as SaleSource],
  }));
  const shareText = (share: number, negativeSlice: boolean) =>
    negativeSlice
      ? "fuori dalla torta"
      : `${(share * 100).toLocaleString("it-IT", { maximumFractionDigits: 1 })}%`;
  const pieTotalLabel = negative ? "persi in totale" : "in totale";
  const pieNote =
    "Quote calcolate sui valori positivi: un saldo negativo per resi resta fuori dalla torta.";

  const selectedBook = state.book ? bookTitles.get(state.book) : null;
  // A book without sales (e.g. opened from the pen name page) still shows in the picker.
  const unsold = state.book && !selectedBook ? catalog.find((c) => c.id === state.book) : undefined;
  const filterBooks: SaleBook[] = unsold
    ? [
        ...books,
        {
          key: unsold.id,
          title: unsold.title,
          account: unsold.account,
          series: unsold.series,
          asins: [],
        },
      ]
    : books;
  // Returns view: each movement with something in the selected formats, latest first.
  const hasAmount = (r: SaleRecord) => {
    const s = sumRecords([r], sources);
    return s.units !== 0 || s.kenp !== 0 || s.royalty !== 0;
  };
  const movements = negative
    ? current
        .filter(hasAmount)
        .sort(
          (a, b) =>
            b.d.localeCompare(a.d) || b.re + b.rp + b.rh + b.rk - (a.re + a.rp + a.rh + a.rk),
        )
    : [];
  const prevMovements = negative ? previous.filter(hasAmount).length : 0;
  const MOVEMENTS_SHOWN = 200;
  const avgPerUnit = totals.units
    ? (totals.royalty - totals.bySource.kenp.royalty) / totals.units
    : 0;
  const prevAvgPerUnit = prevTotals.units
    ? (prevTotals.royalty - prevTotals.bySource.kenp.royalty) / prevTotals.units
    : 0;

  return (
    <main className="mx-auto flex w-full max-w-7xl flex-col gap-5 p-4 sm:p-6">
      <Header onSync={() => setSyncOpen(true)} />
      <ImportStatus imports={imports} today={today} />
      <UnresolvedBanner
        books={books}
        imports={imports}
        booksImportedAt={booksImportedAt}
        onShow={() => {
          setOnlyUnresolved(true);
          document.getElementById("sales-books")?.scrollIntoView({ behavior: "smooth" });
        }}
      />

      <Filters
        state={state}
        update={update}
        markets={marketsAll}
        books={filterBooks}
        range={range}
        granularity={granularity}
      />

      {selectedBook && (
        <div className="flex items-center gap-2 rounded-lg bg-accent px-3 py-2 text-sm text-accent-foreground">
          <span>
            Libro: <strong>{selectedBook.title}</strong> ({accountLabel(selectedBook.account)})
          </span>
          <Button
            size="sm"
            variant="ghost"
            className="ml-auto"
            onClick={() => update({ book: null })}
          >
            <XIcon />
            Tutti i libri
          </Button>
        </div>
      )}

      <section
        aria-label="Riepilogo"
        className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-7"
        data-testid="sales-kpis"
      >
        <div className="flex flex-col gap-1 rounded-xl border p-4 lg:col-span-3 xl:col-span-2">
          <span className="text-sm text-muted-foreground">
            {negative ? "Royalty perse per resi" : "Royalty nel periodo"}
          </span>
          <span className="text-5xl font-semibold tracking-tight" data-testid="sales-hero">
            {formatEuro(totals.royalty)}
          </span>
          {oneDay ? (
            // One day: an average says nothing, whether KDP has reported it does.
            <span className="text-sm text-muted-foreground" data-testid="sales-freshness">
              {lastDataDay !== null && lastDataDay >= range.to
                ? "Dati parziali: KDP aggiorna i report con qualche ora di ritardo."
                : `KDP non ha ancora dati per questo giorno${
                    lastDataDay ? ` (ultimi dati: ${dayMonthLabel(lastDataDay)})` : ""
                  }: i report arrivano con qualche ora di ritardo.`}
            </span>
          ) : (
            <span className="text-sm text-muted-foreground" data-testid="sales-daily-average">
              {days ? (
                <>
                  Media giornaliera{" "}
                  <span className="font-medium text-foreground tabular-nums">
                    {formatEuro(totals.royalty / days)}
                  </span>{" "}
                  su {formatInt(days)} {days === 1 ? "giorno" : "giorni"}
                </>
              ) : (
                "Media giornaliera –"
              )}
            </span>
          )}
          <Delta
            value={change(totals.royalty, prevTotals.royalty)}
            previous={formatEuro(prevTotals.royalty)}
            label={compareLabel}
            invert={negative}
          />
        </div>
        <Tile
          label={negative ? "Copie rese" : "Copie vendute"}
          value={formatInt(totals.units)}
          delta={change(totals.units, prevTotals.units)}
          previous={formatInt(prevTotals.units)}
          compareTo={compareLabel}
          invert={negative}
        />
        <Tile
          label={negative ? "Pagine KENP stornate" : "Pagine KENP lette"}
          value={formatInt(totals.kenp)}
          delta={change(totals.kenp, prevTotals.kenp)}
          previous={formatInt(prevTotals.kenp)}
          compareTo={compareLabel}
          invert={negative}
        />
        {negative ? (
          <Tile
            label="Movimenti negativi"
            value={formatInt(movements.length)}
            delta={change(movements.length, prevMovements)}
            previous={formatInt(prevMovements)}
            compareTo={compareLabel}
            invert
          />
        ) : (
          <Tile
            label="Royalty media per copia"
            value={totals.units ? formatEuro(avgPerUnit) : "–"}
            delta={totals.units && prevTotals.units ? change(avgPerUnit, prevAvgPerUnit) : null}
            previous={prevTotals.units ? formatEuro(prevAvgPerUnit) : "–"}
            compareTo={compareLabel}
          />
        )}
        {!negative && (
          <div className="flex flex-col gap-1 rounded-xl border p-4" data-testid="forecast-tile">
            <span className="text-sm text-muted-foreground">Previsione del mese</span>
            <span className="text-3xl font-semibold tabular-nums">
              {formatEuro(forecast.forecast)}
            </span>
            {lastMonth ? (
              <Delta
                value={change(forecast.forecast, lastMonth.royalty)}
                previous={formatEuro(lastMonth.royalty)}
                label="vs mese scorso"
              />
            ) : null}
            <span className="text-xs text-muted-foreground">{forecastNote}</span>
          </div>
        )}
        {!negative && (
          <GoalTile
            goals={goals}
            account={state.account}
            monthToDate={monthToDate}
            forecast={forecastByAccount}
            today={today}
          />
        )}
      </section>

      {negative && (
        <section
          className="flex flex-col gap-3 rounded-xl border p-4"
          aria-label="Movimenti negativi"
          data-testid="negative-movements"
        >
          <div className="flex flex-col gap-0.5">
            <h2 className="font-semibold">Movimenti negativi</h2>
            <p className="text-xs text-muted-foreground">
              Resi e storni come li registra KDP, nel giorno in cui avvengono: copie rese, pagine
              KENP stornate e royalty perse per libro e mercato. Tutta la pagina mostra solo questi
              importi, in positivo.
            </p>
          </div>
          {movements.length === 0 ? (
            <p className="text-sm text-muted-foreground">Nessun reso nel periodo.</p>
          ) : (
            <div className="max-h-96 overflow-auto">
              <table className="w-full min-w-[40rem] text-left text-sm">
                <thead>
                  <tr className="border-b text-xs text-muted-foreground">
                    <th className="py-2 pr-3 font-medium">Giorno</th>
                    <th className="py-2 pr-3 font-medium">Libro</th>
                    <th className="py-2 pr-3 font-medium">Mercato</th>
                    <th className="py-2 pr-3 text-right font-medium">Copie rese</th>
                    <th className="py-2 pr-3 text-right font-medium">KENP</th>
                    <th className="py-2 text-right font-medium">Royalty perse</th>
                  </tr>
                </thead>
                <tbody>
                  {movements.slice(0, MOVEMENTS_SHOWN).map((r) => {
                    const s = sumRecords([r], sources);
                    return (
                      <tr key={`${r.d}-${r.m}-${r.book}`} className="border-b last:border-0">
                        <td className="py-1.5 pr-3 text-muted-foreground tabular-nums">
                          {dayLabel(r.d)}
                        </td>
                        <td className="max-w-72 truncate py-1.5 pr-3">
                          {bookTitles.get(r.book)?.title ?? r.book}
                        </td>
                        <td className="py-1.5 pr-3">{marketplaceLabel(r.m)}</td>
                        <td className="py-1.5 pr-3 text-right tabular-nums">
                          {formatInt(s.units)}
                        </td>
                        <td className="py-1.5 pr-3 text-right tabular-nums">{formatInt(s.kenp)}</td>
                        <td className="py-1.5 text-right font-medium tabular-nums">
                          {formatEuro(s.royalty)}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
              {movements.length > MOVEMENTS_SHOWN && (
                <p className="pt-2 text-xs text-muted-foreground">
                  I primi {MOVEMENTS_SHOWN} di {formatInt(movements.length)}: restringi il periodo o
                  filtra un libro per vederli tutti.
                </p>
              )}
            </div>
          )}
        </section>
      )}

      {hasAds && (
        <section
          aria-label="Pubblicità"
          className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4"
          data-testid="ads-kpis"
        >
          <Tile
            label="Spesa Ads"
            value={formatEuro(adTotals.spend)}
            delta={change(adTotals.spend, adPrevTotals.spend)}
            previous={formatEuro(adPrevTotals.spend)}
            invert
          />
          <Tile
            label="Netto (royalty meno Ads)"
            value={formatEuro(totals.royalty - adTotals.spend)}
            delta={change(totals.royalty - adTotals.spend, prevTotals.royalty - adPrevTotals.spend)}
            previous={formatEuro(prevTotals.royalty - adPrevTotals.spend)}
          />
          <Tile
            label="ACoS"
            value={acos(adTotals) === null ? "–" : `${Math.round(acos(adTotals)!)}%`}
            delta={null}
            previous={`vendite attribuite ${formatEuro(adTotals.sales)}`}
            hint="spesa su vendite attribuite da Amazon"
          />
          <Tile
            label="Spesa su royalty"
            value={
              totals.royalty > 0 ? `${Math.round((adTotals.spend / totals.royalty) * 100)}%` : "–"
            }
            delta={null}
            previous={`${formatInt(adTotals.clicks)} clic, ${formatInt(adTotals.orders)} ordini`}
            hint="quanto della royalty se ne va in pubblicità"
          />
        </section>
      )}

      <Panel
        title="Andamento"
        description={`${negative ? "Resi: " : ""}${METRICS.find((m) => m.value === state.metric)!.label} per ${GRANULARITIES.find((g) => g.value === granularity)!.label.toLowerCase()}, ${oneDay ? dayLabel(range.from) : `${bucketLabel(range.from, "day")} – ${bucketLabel(range.to, "day")}`}`}
        actions={
          <div role="radiogroup" aria-label="Misura" className="flex rounded-md border p-0.5">
            {METRICS.map((m) => (
              <button
                key={m.value}
                type="button"
                role="radio"
                aria-checked={state.metric === m.value}
                onClick={() => update({ metric: m.value })}
                className={cn(
                  "rounded px-2.5 py-1 text-xs font-medium",
                  state.metric === m.value
                    ? "bg-primary text-primary-foreground"
                    : "text-muted-foreground hover:text-foreground",
                )}
              >
                {m.label}
              </button>
            ))}
          </div>
        }
        table={{
          headers: ["Periodo", ...trendSeries.map((s) => s.label), "Totale"],
          rows: series.map((b) => [
            detail(b.start),
            ...trendSeries.map((s) => metricFormat(valueOf(b.sums, s.key))),
            metricFormat(trendSeries.reduce((sum, s) => sum + valueOf(b.sums, s.key), 0)),
          ]),
        }}
      >
        {trendSeries.length > 1 && <Legend series={trendSeries} />}
        <StackedColumns
          data={series.map((b) => ({
            label: bucketLabel(b.start, granularity),
            detail: detail(b.start),
            values: trendSeries.map((s) => valueOf(b.sums, s.key)),
          }))}
          series={trendSeries}
          format={metricFormat}
          formatAxis={metricAxis}
          label="Andamento nel periodo"
        />
      </Panel>

      <div className="grid gap-5 lg:grid-cols-2">
        <Panel
          title="Top 5 titoli"
          description={`${negative ? "Resi: " : ""}${metricLabel} dei cinque libri migliori nel periodo, il resto in «${OTHER_BOOKS}». ${pieNote}`}
          table={{
            headers: ["Libro", metricLabel, "Quota"],
            rows: topSlices.map((s) => [
              s.label,
              metricFormat(s.value),
              shareText(s.share, s.negative),
            ]),
          }}
        >
          <Donut
            slices={topSlices}
            total={topBooks.total}
            totalLabel={pieTotalLabel}
            format={metricFormat}
            label={`${metricLabel} dei cinque libri migliori: ${topSlices
              .map((s) => `${s.label} ${shareText(s.share, s.negative)}`)
              .join(", ")}`}
            onSelect={(key) => update({ book: key })}
            selectable={(key) => key !== OTHER_BOOKS_KEY}
            selectHint="filtra la pagina su questo libro"
            empty={
              negative
                ? "Nessun reso nel periodo con questi filtri."
                : `Nessun libro con ${metricLabel.toLowerCase()} positive nel periodo con questi filtri.`
            }
            testId="pie-top-books"
          />
          {topBooks.negativeRest < 0 && (
            <p className="text-xs text-muted-foreground" data-testid="pie-top-books-negative">
              Titoli con saldo negativo, fuori dalla torta: {metricFormat(topBooks.negativeRest)}
            </p>
          )}
        </Panel>
        <Panel
          title="Per formato"
          description={`${negative ? "Resi: " : ""}${metricLabel} per eBook, cartaceo, copertina rigida e KENP. ${
            state.metric === "units"
              ? "KENP non ha copie: conta solo nelle misure Royalty e Pagine KENP. "
              : ""
          }${pieNote}`}
          table={{
            headers: ["Formato", "Royalty", "Copie", "Quota"],
            rows: formatSlices.map((s) => [
              s.label,
              formatEuro(totals.bySource[s.key as SaleSource].royalty),
              s.key === "kenp"
                ? `${formatInt(totals.kenp)} pagine`
                : formatInt(totals.bySource[s.key as SaleSource].units),
              shareText(s.share, s.negative),
            ]),
          }}
        >
          {state.metric === "kenp" ? (
            <p className="py-6 text-center text-sm text-muted-foreground" data-testid="pie-formats">
              Le pagine KENP vengono da una sola fonte, quindi non c&apos;è nulla da ripartire:{" "}
              {formatInt(totals.kenp)} pagine nel periodo. Scegli Royalty o Copie per confrontare i
              formati.
            </p>
          ) : (
            <Donut
              slices={formatSlices}
              total={formatShares.total}
              totalLabel={pieTotalLabel}
              format={metricFormat}
              label={`${metricLabel} per formato: ${formatSlices
                .map((s) => `${s.label} ${shareText(s.share, s.negative)}`)
                .join(", ")}`}
              empty={
                formatSlices.length === 0
                  ? "Nessun formato selezionato nei filtri per questa misura."
                  : negative
                    ? "Nessun reso nel periodo con questi filtri."
                    : `Nessuna vendita con ${metricLabel.toLowerCase()} positive nel periodo con questi filtri.`
              }
              testId="pie-formats"
            />
          )}
        </Panel>
      </div>

      {/* One day has nothing to accumulate. */}
      {!oneDay && (
        <Panel
          title="Royalty cumulate"
          description="Totale progressivo nel periodo"
          table={{
            headers: ["Periodo", "Cumulato"],
            rows: cumulative.map((c) => [c.detail, formatEuro(c.value)]),
          }}
        >
          <AreaLine
            data={cumulative}
            format={formatEuro}
            formatAxis={formatEuroCompact}
            label="Royalty cumulate"
          />
        </Panel>
      )}

      <div className="grid gap-5 lg:grid-cols-2">
        <Panel
          title="Per mercato"
          description={
            negative
              ? "Royalty perse per resi, per marketplace Amazon"
              : "Royalty per marketplace Amazon"
          }
          table={{
            headers: ["Mercato", "Royalty", "Copie", "KENP"],
            rows: byMarket.map(([m, s]) => [
              marketplaceLabel(m),
              formatEuro(s.royalty),
              formatInt(s.units),
              formatInt(s.kenp),
            ]),
          }}
        >
          <BarList
            label="Royalty per mercato"
            rows={byMarket.slice(0, 10).map(([m, s]) => ({
              key: m,
              label: marketplaceLabel(m),
              value: Math.max(0, s.royalty),
              display: formatEuro(s.royalty),
              detail: `${formatInt(s.units)} ${negative ? "copie rese" : "copie"}`,
            }))}
          />
        </Panel>
        <Panel
          title="Per collana"
          description={
            negative
              ? "Royalty perse per resi, per collana KDP"
              : "Royalty dei libri raggruppati per collana KDP"
          }
          table={{
            headers: ["Collana", "Royalty", "Copie"],
            rows: bySeries.map(([k, s]) => [k, formatEuro(s.royalty), formatInt(s.units)]),
          }}
        >
          <BarList
            label="Royalty per collana"
            rows={bySeries.slice(0, 10).map(([k, s]) => ({
              key: k,
              label: k,
              value: Math.max(0, s.royalty),
              display: formatEuro(s.royalty),
              detail: `${formatInt(s.units)} copie`,
            }))}
          />
        </Panel>
      </div>

      <section
        id="sales-books"
        className="flex flex-col gap-3 rounded-xl border p-4"
        aria-label="Libri"
      >
        <div className="flex flex-col gap-0.5">
          <h2 className="font-semibold">Libri</h2>
          <p className="text-xs text-muted-foreground">
            {negative && "Solo i resi: copie rese, pagine stornate e royalty perse. "}
            Clicca un titolo per filtrare tutta la pagina su quel libro.
            {sparkBuckets.length > 1 && ` Tendenza: ultimi ${sparkBuckets.length} periodi.`}
          </p>
          {onlyUnresolved && (
            <p className="text-xs" data-testid="only-unresolved">
              Solo i titoli senza libro.{" "}
              <button
                type="button"
                onClick={() => setOnlyUnresolved(false)}
                className="text-primary hover:underline"
              >
                Mostra tutti
              </button>
            </p>
          )}
        </div>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[52rem] text-left text-sm" data-testid="sales-books">
            <thead>
              <tr className="border-b text-xs text-muted-foreground">
                <SortHeader sort={bookSort} onSort={setBookSort} column="title" label="Libro" />
                <SortHeader
                  sort={bookSort}
                  onSort={setBookSort}
                  column="ebook"
                  label="eBook"
                  right
                />
                <SortHeader
                  sort={bookSort}
                  onSort={setBookSort}
                  column="paperback"
                  label="Cartaceo"
                  right
                />
                <SortHeader
                  sort={bookSort}
                  onSort={setBookSort}
                  column="hardcover"
                  label="Rigida"
                  right
                />
                <SortHeader sort={bookSort} onSort={setBookSort} column="kenp" label="KENP" right />
                <SortHeader
                  sort={bookSort}
                  onSort={setBookSort}
                  column="royalty"
                  label="Royalty"
                  right
                />
                <SortHeader
                  sort={bookSort}
                  onSort={setBookSort}
                  column="royalty"
                  label="Quota"
                  right
                />
                {hasAds && (
                  <SortHeader sort={bookSort} onSort={setBookSort} column="ads" label="Ads" right />
                )}
                {hasAds && (
                  <SortHeader
                    sort={bookSort}
                    onSort={setBookSort}
                    column="net"
                    label="Netto"
                    right
                  />
                )}
                <th className="py-2 pr-3 font-medium">Tendenza</th>
                <SortHeader
                  sort={bookSort}
                  onSort={setBookSort}
                  column="first"
                  label="Prima vendita"
                />
                <SortHeader
                  sort={bookSort}
                  onSort={setBookSort}
                  column="last"
                  label="Ultima vendita"
                />
              </tr>
            </thead>
            <tbody>
              {sortBooks(
                onlyUnresolved ? byBook.filter(([key]) => bookTitles.get(key)?.unresolved) : byBook,
              ).map(([key, s]) => {
                const book = bookTitles.get(key);
                return (
                  <tr key={key} className="border-b last:border-0">
                    <td className="max-w-80 py-2 pr-3">
                      <button
                        type="button"
                        onClick={() => update({ book: key })}
                        className="text-left font-medium hover:underline"
                      >
                        {book?.title ?? key}
                      </button>
                      <span className="block text-xs text-muted-foreground">
                        {book ? accountLabel(book.account) : ""}
                        {book?.unresolved && book.asins.length > 0 && (
                          <>
                            {" · "}
                            {book.asins.map((asin, i) => (
                              <span key={asin}>
                                {i > 0 && ", "}
                                <a
                                  href={`https://www.${topMarket.get(key) ?? "amazon.it"}/dp/${asin}`}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="font-mono hover:underline"
                                  title="Apri su Amazon per riconoscere il libro"
                                >
                                  {asin}
                                </a>
                              </span>
                            ))}
                          </>
                        )}
                        {book?.titleKey && (
                          <>
                            {" · "}
                            <button
                              type="button"
                              onClick={() => setAliasing(book)}
                              className="text-primary hover:underline"
                            >
                              {book.unresolved ? "Assegna titolo" : "Cambia titolo"}
                            </button>
                          </>
                        )}
                      </span>
                    </td>
                    <td className="py-2 pr-3 text-right tabular-nums">
                      {formatInt(s.bySource.ebook.units)}
                    </td>
                    <td className="py-2 pr-3 text-right tabular-nums">
                      {formatInt(s.bySource.paperback.units)}
                    </td>
                    <td className="py-2 pr-3 text-right tabular-nums">
                      {formatInt(s.bySource.hardcover.units)}
                    </td>
                    <td className="py-2 pr-3 text-right tabular-nums">{formatInt(s.kenp)}</td>
                    <td className="py-2 pr-3 text-right font-medium tabular-nums">
                      {formatEuro(s.royalty)}
                    </td>
                    <td className="py-2 pr-3 text-right text-muted-foreground tabular-nums">
                      {totals.royalty > 0
                        ? `${Math.round((s.royalty / totals.royalty) * 100)}%`
                        : "–"}
                    </td>
                    {hasAds && (
                      <td className="py-2 pr-3 text-right text-muted-foreground tabular-nums">
                        {adSpendByBook.get(key) ? formatEuro(adSpendByBook.get(key)!) : "–"}
                      </td>
                    )}
                    {hasAds && (
                      <td
                        className={cn(
                          "py-2 pr-3 text-right font-medium tabular-nums",
                          s.royalty - (adSpendByBook.get(key) ?? 0) < 0 &&
                            "text-red-600 dark:text-red-400",
                        )}
                      >
                        {formatEuro(s.royalty - (adSpendByBook.get(key) ?? 0))}
                      </td>
                    )}
                    <td className="py-2 pr-3">
                      <Sparkline
                        values={bookTrend(key)}
                        label={`Tendenza di ${book?.title ?? key}`}
                      />
                    </td>
                    <td className="py-2 pr-3 text-muted-foreground tabular-nums">
                      {dayLabel(firstSale.get(key))}
                    </td>
                    <td className="py-2 text-muted-foreground tabular-nums">
                      {dayLabel(lastSale.get(key))}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>

      {!negative && seriesReports.length > 0 && (
        <Panel
          title="Read-through delle collane"
          description="Copie di ogni volume nel periodo e quante ne vende per 100 del volume precedente; l'ordine dei volumi si corregge in Libri e ASIN"
          table={{
            headers: ["Collana", "Volume", "Copie", "Dal precedente", "Dal primo"],
            rows: seriesReports.flatMap((report) =>
              report.volumes.map((v, i) => [
                i === 0 ? `${report.series} (${accountLabel(report.account)})` : "",
                `${v.volume}. ${v.title}`,
                formatInt(v.units),
                v.readThrough === null ? "–" : `${Math.round(v.readThrough)}%`,
                i === report.volumes.length - 1 && report.overall !== null
                  ? `${Math.round(report.overall)}%`
                  : "",
              ]),
            ),
          }}
        >
          <div className="flex flex-col gap-4" data-testid="read-through">
            {seriesReports.map((report) => (
              <div key={`${report.account}-${report.series}`} className="flex flex-col gap-1.5">
                <span className="text-sm font-medium">
                  {report.series}{" "}
                  <span className="font-normal text-muted-foreground">
                    · {accountLabel(report.account)}
                    {report.overall !== null &&
                      ` · dal primo all'ultimo volume ${Math.round(report.overall)}%`}
                  </span>
                </span>
                <ol className="flex flex-wrap items-center gap-2 text-sm">
                  {report.volumes.map((v, i) => (
                    <li key={v.key} className="flex items-center gap-2">
                      {i > 0 && (
                        <span
                          className={cn(
                            "rounded-md px-1.5 py-0.5 text-xs font-semibold tabular-nums",
                            v.readThrough === null
                              ? "bg-muted text-muted-foreground"
                              : v.readThrough >= 50
                                ? "bg-green-100 text-green-800 dark:bg-green-500/15 dark:text-green-300"
                                : "bg-amber-100 text-amber-800 dark:bg-amber-500/15 dark:text-amber-300",
                          )}
                        >
                          {v.readThrough === null ? "→" : `→ ${Math.round(v.readThrough)}%`}
                        </span>
                      )}
                      <button
                        type="button"
                        onClick={() => update({ book: v.key })}
                        className="rounded-md border px-2 py-1 text-left hover:bg-muted"
                        title={v.title}
                      >
                        <span className="font-medium">Vol. {v.volume}</span>{" "}
                        <span className="text-muted-foreground">{formatInt(v.units)} copie</span>
                      </button>
                    </li>
                  ))}
                </ol>
              </div>
            ))}
          </div>
        </Panel>
      )}

      {!negative && state.book && impacts.length > 0 && (
        <Panel
          title="Storico prezzi"
          description="Prezzi di listino visti nel Bookshelf a ogni import, con la media giornaliera nei 14 giorni prima e dopo il cambio"
          table={{
            headers: [
              "Dal",
              "Formato",
              "Prezzo",
              "Prima: copie/giorno",
              "Dopo: copie/giorno",
              "Prima: royalty/giorno",
              "Dopo: royalty/giorno",
            ],
            rows: impacts.map((i) => [
              bucketLabel(i.change.date, "day") + " " + i.change.date.slice(0, 4),
              FORMAT_LABELS[i.change.format],
              i.previous ? `${i.previous} → ${i.change.price}` : i.change.price,
              i.before.unitsPerDay.toFixed(2),
              i.after.unitsPerDay.toFixed(2),
              formatEuro(i.before.royaltyPerDay),
              formatEuro(i.after.royaltyPerDay),
            ]),
          }}
        >
          <ol className="flex flex-col gap-2 text-sm" data-testid="price-history">
            {impacts.map((i) => (
              <li
                key={`${i.change.format}-${i.change.date}`}
                className="flex flex-wrap items-baseline gap-x-3 gap-y-1"
              >
                <span className="w-24 text-muted-foreground tabular-nums">
                  {bucketLabel(i.change.date, "day")} {i.change.date.slice(0, 4)}
                </span>
                <span className="w-24 text-muted-foreground">{FORMAT_LABELS[i.change.format]}</span>
                <span className="font-medium">
                  {i.previous
                    ? `${i.previous} → ${i.change.price}`
                    : `${i.change.price} (primo prezzo visto)`}
                </span>
                {i.previous && (
                  <span className="text-xs text-muted-foreground tabular-nums">
                    {i.days} giorni prima {i.before.unitsPerDay.toFixed(2)} copie/giorno,{" "}
                    {formatEuro(i.before.royaltyPerDay)}/giorno · dopo{" "}
                    {i.after.unitsPerDay.toFixed(2)} copie/giorno,{" "}
                    {formatEuro(i.after.royaltyPerDay)}/giorno
                  </span>
                )}
              </li>
            ))}
          </ol>
        </Panel>
      )}

      <div className="grid gap-5 lg:grid-cols-2">
        {/* Under a week some weekdays have no day to average. */}
        {daysBetween(range.from, range.to) >= 6 && (
          <Panel
            title="Giorno della settimana"
            description="Royalty medie per giorno nel periodo"
            table={{
              headers: ["Giorno", "Media"],
              rows: WEEKDAYS.map((d, i) => [d, formatEuro(weekdays[i])]),
            }}
          >
            <StackedColumns
              data={WEEKDAYS.map((d, i) => ({
                label: d.slice(0, 3),
                detail: d,
                values: [weekdays[i]],
              }))}
              series={[{ key: "avg", label: "Media", color: "var(--chart-1)" }]}
              format={formatEuro}
              formatAxis={formatEuroCompact}
              label="Royalty medie per giorno della settimana"
              height={180}
            />
          </Panel>
        )}
        <Panel
          title="Calendario"
          description={`${negative ? "Royalty perse" : "Royalty giornaliere"}, ultime 26 settimane fino al ${bucketLabel(heatEnd, "day")}`}
          table={{
            headers: ["Giorno", "Royalty"],
            rows: [...daily]
              .filter(([, v]) => v !== 0)
              .map(([d, v]) => [bucketLabel(d, "day") + " " + d.slice(0, 4), formatEuro(v)]),
          }}
        >
          <Heatmap
            weeks={heatWeeks}
            format={formatEuro}
            label="Royalty giornaliere"
            weekLabels={heatWeeks.map((w) => bucketLabel(w[0].key, "day"))}
          />
        </Panel>
      </div>

      {hasAds && (
        <Panel
          title="Pubblicità"
          description={`Spesa Ads e royalty per ${GRANULARITIES.find((g) => g.value === granularity)!.label.toLowerCase()}`}
          table={{
            headers: ["Periodo", "Spesa Ads", "Royalty", "Netto"],
            rows: adSeries.map((b, i) => [
              detail(b.start),
              formatEuro(b.spend),
              formatEuro(series[i].sums.royalty),
              formatEuro(series[i].sums.royalty - b.spend),
            ]),
          }}
        >
          <Legend series={adTrendSeries} />
          <MultiLine
            xs={adSeries.map((_, i) => i)}
            series={adTrendSeries}
            values={[series.map((b) => b.sums.royalty), adSeries.map((b) => b.spend)]}
            format={formatEuro}
            xLabel={(i) => detail(adSeries[i]?.start ?? range.from)}
            label="Spesa Ads e royalty"
          />
        </Panel>
      )}

      {!negative && launchSeries.length > 0 && (
        <Panel
          title="Curve di lancio"
          description={`Copie cumulate nei primi ${LAUNCH_DAYS} giorni dalla prima vendita: i ${launchSeries.length} libri più venduti del periodo`}
          table={{
            headers: ["Libro", "7 giorni", "30 giorni", `${LAUNCH_DAYS} giorni`],
            rows: launchSeries.map((s, i) => [
              s.label,
              formatInt(launchValues[i][7] ?? launchValues[i].at(-1) ?? 0),
              formatInt(launchValues[i][30] ?? launchValues[i].at(-1) ?? 0),
              formatInt(launchValues[i][LAUNCH_DAYS] ?? launchValues[i].at(-1) ?? 0),
            ]),
          }}
        >
          <Legend series={launchSeries} />
          <MultiLine
            xs={Array.from({ length: LAUNCH_DAYS + 1 }, (_, i) => i)}
            series={launchSeries}
            values={launchValues}
            format={formatInt}
            xLabel={(d) => `Giorno ${d}`}
            label="Curve di lancio"
          />
        </Panel>
      )}

      <SyncDialog open={syncOpen} onOpenChange={setSyncOpen} origin={origin} />
      <TitleAliasDialog book={aliasing} catalog={catalog} onClose={() => setAliasing(null)} />
    </main>
  );
}

/** Last import per account; amber when older than a week. */
function ImportStatus({
  imports,
  today,
}: {
  imports: Partial<Record<KdpAccount, SalesImportInfo>>;
  today: string;
}) {
  const now = new Date(`${today}T23:59:59Z`);
  return (
    <p className="flex flex-wrap gap-x-4 gap-y-1 text-sm text-muted-foreground">
      {KDP_ACCOUNTS.map(({ value, label }) => {
        const info = imports[value];
        const days = daysSince(info?.importedAt ?? null, now);
        const stale = days === null || days >= SALES_STALE_DAYS;
        return (
          <span key={value} className="inline-flex items-center gap-1.5">
            {label}:{" "}
            {info ? (
              <>
                aggiornato <LocalDateTime value={new Date(info.importedAt)} />
              </>
            ) : (
              "mai importato"
            )}
            {stale && (
              <span
                data-testid="stale-badge"
                className="rounded-md bg-amber-100 px-1.5 py-0.5 text-xs font-medium text-amber-800 dark:bg-amber-500/15 dark:text-amber-300"
              >
                {days === null ? "da importare" : `${days} giorni fa`}
              </span>
            )}
          </span>
        );
      })}
      <span className="inline-block">Royalty in EUR, stime KDP.</span>
    </p>
  );
}

/** Title families the Bookshelf import does not know: the books page fixes most of them. */
function UnresolvedBanner({
  books,
  imports,
  booksImportedAt,
  onShow,
}: {
  books: SaleBook[];
  imports: Partial<Record<KdpAccount, SalesImportInfo>>;
  booksImportedAt: Partial<Record<KdpAccount, string>>;
  onShow: () => void;
}) {
  const counts = unresolvedCounts(books);
  const entries = KDP_ACCOUNTS.filter(({ value }) => counts[value] > 0);
  if (entries.length === 0) return null;
  return (
    <div
      role="status"
      data-testid="unresolved-banner"
      className="flex flex-col gap-1 rounded-xl border border-amber-300/60 bg-amber-50 px-4 py-3 text-sm text-amber-900 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-200"
    >
      {entries.map(({ value, label }) => {
        const booksAt = booksImportedAt[value];
        const salesAt = imports[value]?.importedAt;
        // A Bookshelf imported after the sales cannot be the cause: KDP no longer lists them.
        const bookshelfFresh = !!booksAt && (!salesAt || booksAt >= salesAt);
        const n = counts[value];
        return (
          <span key={value}>
            <strong>{n}</strong> {n === 1 ? "titolo" : "titoli"} senza libro in «{label}»:{" "}
            {bookshelfFresh ? (
              <>
                il Bookshelf è aggiornato, quindi questi titoli non sono più su KDP (rimossi o non
                pubblicati) oppure sono di un altro account. Dai loro un nome con «Assegna titolo»
                nella tabella dei libri: gli ASIN si aprono su Amazon per riconoscerli.{" "}
              </>
            ) : (
              <>
                importa il Bookshelf di quell&apos;account da{" "}
                <Link href="/kdp/libri" className="font-medium underline">
                  Libri e ASIN
                </Link>
                , oppure assegna un titolo dalla tabella dei libri qui sotto.{" "}
              </>
            )}
            <button type="button" onClick={onShow} className="font-medium underline">
              Mostra
            </button>
          </span>
        );
      })}
    </div>
  );
}

const WEEKDAYS = ["Lunedì", "Martedì", "Mercoledì", "Giovedì", "Venerdì", "Sabato", "Domenica"];

function Header({ onSync }: { onSync: () => void }) {
  return (
    <>
      <PageHeader
        icon={TrendingUpIcon}
        title="Vendite KDP"
        description="Storico di copie, pagine KENP e royalty dei tuoi libri, per periodo, mercato, formato e titolo."
        actions={
          <>
            <Button asChild variant="outline">
              <Link href="/kdp/ads/importa">
                <MegaphoneIcon />
                Spesa Ads
              </Link>
            </Button>
            <Button onClick={onSync}>
              <UploadIcon />
              Aggiorna dati
            </Button>
          </>
        }
      />
      <KdpTabs current="sales" />
    </>
  );
}

export function Delta({
  value,
  previous,
  invert,
  label = "vs periodo precedente",
}: {
  value: number | null;
  previous: string;
  invert?: boolean;
  label?: string;
}) {
  if (value === null) {
    return (
      <span className="text-xs text-muted-foreground">Nessun dato nel periodo precedente</span>
    );
  }
  const up = value >= 0;
  const good = invert ? !up : up;
  const Icon = up ? ArrowUpRightIcon : ArrowDownRightIcon;
  return (
    <span className="flex items-center gap-1 text-xs">
      <span
        className={cn(
          "flex items-center gap-0.5 font-medium",
          good ? "text-emerald-700 dark:text-emerald-300" : "text-red-700 dark:text-red-300",
        )}
      >
        <Icon className="size-3.5" aria-hidden />
        {/* From almost nothing the ratio means little: cap what is shown. */}
        {Math.abs(value) > 999
          ? up
            ? "oltre +999"
            : "oltre −999"
          : `${up ? "+" : "−"}${Math.abs(Math.round(value))}`}
        %
      </span>
      <span className="text-muted-foreground">
        {label} ({previous})
      </span>
    </span>
  );
}

export function Tile({
  label,
  value,
  delta,
  previous,
  invert,
  hint,
  compareTo,
}: {
  label: string;
  value: string;
  delta: number | null;
  previous: string;
  /** What the delta compares with ("vs periodo precedente" by default). */
  compareTo?: string;
  /** Up is bad (a cost): swap the colors. */
  invert?: boolean;
  /** Shown instead of the comparison when `delta` is null. */
  hint?: string;
}) {
  return (
    <div className="flex flex-col gap-1 rounded-xl border p-4" data-testid="stat-tile">
      <span className="text-sm text-muted-foreground">{label}</span>
      <span className="text-3xl font-semibold">{value}</span>
      {delta === null && hint ? (
        <span className="text-xs text-muted-foreground">
          {previous} · {hint}
        </span>
      ) : (
        <Delta value={delta} previous={previous} invert={invert} label={compareTo} />
      )}
    </div>
  );
}

export function Panel({
  title,
  description,
  actions,
  table,
  children,
}: {
  title: string;
  description: string;
  actions?: React.ReactNode;
  table: { headers: string[]; rows: string[][] };
  children: React.ReactNode;
}) {
  return (
    <section className="flex min-w-0 flex-col gap-3 rounded-xl border p-4" aria-label={title}>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="flex flex-col gap-0.5">
          <h2 className="font-semibold">{title}</h2>
          <p className="text-xs text-muted-foreground">{description}</p>
        </div>
        {actions}
      </div>
      {children}
      <details className="text-sm">
        <summary className="cursor-pointer text-muted-foreground">Mostra tabella</summary>
        <div className="mt-2 max-h-80 overflow-auto">
          <table className="w-full text-left">
            <thead>
              <tr className="border-b text-muted-foreground">
                {table.headers.map((h, i) => (
                  <th key={h} className={cn("py-1 pr-3 font-medium", i > 0 && "text-right")}>
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {table.rows.map((row, r) => (
                <tr key={r} className="border-b last:border-0">
                  {row.map((cell, i) => (
                    <td key={i} className={cn("py-1 pr-3", i > 0 && "text-right tabular-nums")}>
                      {cell}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
    </section>
  );
}

function Filters({
  state,
  update,
  markets,
  books,
  range,
  granularity,
}: {
  state: SalesState;
  update: (patch: Partial<SalesState>) => void;
  markets: string[];
  books: SaleBook[];
  range: { from: string; to: string };
  granularity: Granularity;
}) {
  const toggle = <T extends string>(list: T[], value: T) =>
    list.includes(value) ? list.filter((v) => v !== value) : [...list, value];
  const sortedBooks = [...books].sort((a, b) => a.title.localeCompare(b.title, "it"));

  return (
    <section aria-label="Filtri" className="flex flex-col gap-3 rounded-xl border bg-muted/30 p-3">
      <div className="flex flex-wrap items-end gap-3">
        <Field label="Periodo">
          <Select
            value={state.period}
            onValueChange={(v) => update({ period: v as Period, ...(v === "custom" ? range : {}) })}
          >
            <SelectTrigger className="w-44" aria-label="Periodo">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {PERIODS.map((p) => (
                <SelectItem key={p.value} value={p.value}>
                  {p.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </Field>
        {state.period === "custom" && (
          <>
            <Field label="Dal">
              <Input
                type="date"
                value={state.from}
                onChange={(e) => e.target.value && update({ from: e.target.value })}
                className="w-40"
                aria-label="Dal"
              />
            </Field>
            <Field label="Al">
              <Input
                type="date"
                value={state.to}
                onChange={(e) => e.target.value && update({ to: e.target.value })}
                className="w-40"
                aria-label="Al"
              />
            </Field>
          </>
        )}
        <Field label="Account">
          <Select
            value={state.account}
            onValueChange={(v) => update({ account: v as KdpAccountScope })}
          >
            <SelectTrigger className="w-48" aria-label="Account">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="core">{KDP_CORE_LABEL}</SelectItem>
              <SelectItem value="all">Tutti gli account</SelectItem>
              {KDP_ACCOUNTS.map(({ value, label }) => (
                <SelectItem key={value} value={value}>
                  {label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </Field>
        <Field label="Libro">
          <Select
            value={state.book ?? "all"}
            onValueChange={(v) => update({ book: v === "all" ? null : v })}
          >
            <SelectTrigger className="w-64" aria-label="Libro">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">Tutti i libri</SelectItem>
              {sortedBooks.map((b) => (
                <SelectItem key={b.key} value={b.key}>
                  {b.title}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </Field>
        <Field label="Raggruppa per">
          <Select
            value={state.granularity}
            onValueChange={(v) => update({ granularity: v as Granularity | "auto" })}
          >
            <SelectTrigger className="w-40" aria-label="Raggruppa per">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="auto">
                Automatico (
                {GRANULARITIES.find((g) => g.value === granularity)!.label.toLowerCase()})
              </SelectItem>
              {GRANULARITIES.map((g) => (
                <SelectItem key={g.value} value={g.value}>
                  {g.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </Field>
      </div>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <ChipGroup label="Formati">
          {SALE_SOURCES.map((s) => (
            <Chip
              key={s}
              pressed={state.sources.includes(s)}
              color={SOURCE_COLORS[s]}
              onClick={() => {
                const next = toggle(state.sources, s);
                if (next.length) update({ sources: next });
              }}
            >
              {SOURCE_LABELS[s]}
            </Chip>
          ))}
        </ChipGroup>
        <label className="flex items-center gap-2 text-xs font-medium">
          <Checkbox
            checked={state.negative}
            onCheckedChange={(checked) => update({ negative: checked === true })}
            aria-label="Solo resi (movimenti negativi)"
          />
          Solo resi (movimenti negativi)
        </label>
        <ChipGroup label="Mercati">
          {markets.map((m) => (
            <Chip
              key={m}
              pressed={state.markets.length === 0 || state.markets.includes(m)}
              onClick={() => {
                const current = state.markets.length === 0 ? markets : state.markets;
                const next = toggle(current, m);
                update({
                  markets: next.length === markets.length || next.length === 0 ? [] : next,
                });
              }}
            >
              {marketplaceLabel(m)}
            </Chip>
          ))}
        </ChipGroup>
      </div>
    </section>
  );
}

export function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-col gap-1">
      <span className="text-xs font-medium text-muted-foreground">{label}</span>
      {children}
    </div>
  );
}

export function ChipGroup({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div role="group" aria-label={label} className="flex flex-wrap items-center gap-1.5">
      <span className="mr-1 text-xs font-medium text-muted-foreground">{label}</span>
      {children}
    </div>
  );
}

export function Chip({
  pressed,
  color,
  onClick,
  children,
}: {
  pressed: boolean;
  color?: string;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      aria-pressed={pressed}
      onClick={onClick}
      className={cn(
        "flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs transition-colors focus-visible:ring-[3px] focus-visible:ring-ring/50 focus-visible:outline-none",
        pressed
          ? "border-foreground/20 bg-background font-medium"
          : "text-muted-foreground line-through opacity-70",
      )}
    >
      {color && (
        <span aria-hidden className="size-2 rounded-[2px]" style={{ backgroundColor: color }} />
      )}
      {children}
    </button>
  );
}

function SyncDialog({
  open,
  onOpenChange,
  origin,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  origin: string;
}) {
  async function copyScript() {
    try {
      await navigator.clipboard.writeText(salesCollectorSource(origin));
      toast.success("Script copiato");
    } catch {
      toast.error("Copia non riuscita.");
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Aggiorna le vendite</DialogTitle>
          <DialogDescription>
            Lo storico si legge dai Report di KDP nel tuo browser, dove sei già collegato:
            l&apos;app non conosce la tua password. Ogni aggiornamento sostituisce i dati
            dell&apos;account con quelli più recenti.
          </DialogDescription>
        </DialogHeader>
        <ExtensionSync defaultSteps={["sales", "books"]} onDone={() => onOpenChange(false)} />
        <ol className="flex list-decimal flex-col gap-3 pl-5 text-sm">
          <li>
            <BookmarkletStep
              origin={origin}
              specific={{
                href: salesBookmarkletHref(origin),
                name: "Vendite KDP",
                page: "i Report",
              }}
            />
          </li>
          <li>
            Apri i{" "}
            <a
              href="https://kdpreports.amazon.com/dashboard"
              target="_blank"
              rel="noopener noreferrer"
              className="text-primary hover:underline"
            >
              Report di KDP
            </a>{" "}
            con l&apos;account da aggiornare e clicca il preferito: in basso a destra vedi
            l&apos;avanzamento (circa un minuto), poi torna qui.
          </li>
          <li>Scegli l&apos;account e conferma l&apos;importazione.</li>
        </ol>
        <p className="text-xs text-muted-foreground">
          In alternativa{" "}
          <button type="button" onClick={copyScript} className="text-primary hover:underline">
            copia lo script
          </button>{" "}
          e incollalo nella console del browser su kdpreports.amazon.com.
        </p>
      </DialogContent>
    </Dialog>
  );
}
