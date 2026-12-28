import { describe, expect, it } from "vitest";

import {
  autoGranularity,
  bucketStart,
  change,
  comparisonRange,
  coveredDays,
  decodeSalesHash,
  encodeSalesHash,
  filterRecords,
  isNegativeMovement,
  launchCurve,
  metricOf,
  metricSources,
  negativeMovements,
  NO_PEN_NAME,
  OTHER_BOOKS_KEY,
  OTHER_PEN_NAMES,
  parseTitleKey,
  penNameSeries,
  periodRange,
  previousMonthToDate,
  previousPeriod,
  salesSyncFrom,
  SALE_SOURCES,
  SALES_PERIODS,
  type SaleRecord,
  salesPayloadSchema,
  sourceShares,
  sumRecords,
  timeSeries,
  topBookShares,
  weekdayAverages,
} from "./kdp-sales";

const ALL = new Set(SALE_SOURCES);

const rec = (d: string, fields: Partial<SaleRecord> = {}): SaleRecord => ({
  d,
  a: "main",
  m: "Amazon.it",
  book: "b1",
  eu: 0,
  pu: 0,
  hu: 0,
  k: 0,
  re: 0,
  rp: 0,
  rh: 0,
  rk: 0,
  ...fields,
});

describe("parseTitleKey", () => {
  it("reads the ASIN of each format", () => {
    expect(parseTitleKey("DIGITAL=B0FZLK9KY5:PRINT=B0FZLPHPMJ:HARDCOVER=B0GJPH9MN5:")).toEqual({
      ebook: "B0FZLK9KY5",
      paperback: "B0FZLPHPMJ",
      hardcover: "B0GJPH9MN5",
    });
    expect(parseTitleKey(":PRINT=B0HF5CVG7S::")).toEqual({
      ebook: null,
      paperback: "B0HF5CVG7S",
      hardcover: null,
    });
  });
});

describe("sums", () => {
  const records = [
    rec("2026-10-01", { eu: 1, re: 3.5, k: 100, rk: 0.4 }),
    rec("2026-10-02", { pu: 2, rp: 6 }),
  ];

  it("adds every source", () => {
    const sums = sumRecords(records, ALL);
    expect(sums.units).toBe(3);
    expect(sums.kenp).toBe(100);
    expect(sums.royalty).toBeCloseTo(9.9);
    expect(sums.bySource.paperback).toEqual({ royalty: 6, units: 2 });
  });

  it("counts only the selected sources", () => {
    const sums = sumRecords(records, new Set(["paperback"] as const));
    expect(sums).toMatchObject({ units: 2, royalty: 6, kenp: 0 });
  });
});

describe("filterRecords", () => {
  it("filters by period, account, marketplace and book", () => {
    const records = [
      rec("2026-09-30"),
      rec("2026-10-01"),
      rec("2026-10-01", { a: "secondary" }),
      rec("2026-10-01", { m: "Amazon.com" }),
      rec("2026-10-01", { book: "b2" }),
    ];
    const result = filterRecords(records, {
      from: "2026-10-01",
      to: "2026-10-31",
      account: "main",
      markets: new Set(["Amazon.it"]),
      book: "b1",
    });
    expect(result).toHaveLength(1);
  });
});

describe("periods and buckets", () => {
  it("computes the previous period of the same length", () => {
    expect(previousPeriod("2026-10-01", "2026-10-31")).toEqual({
      from: "2026-08-31",
      to: "2026-09-30",
    });
  });

  it("reads the last three months incrementally, or everything the first time", () => {
    expect(salesSyncFrom(null, "2026-10-27")).toBeNull();
    expect(salesSyncFrom("2026-10-26", "2026-10-27")).toBe("2026-08-01");
    expect(salesSyncFrom("2026-01-15", "2026-10-27")).toBe("2026-01-01");
    expect(salesSyncFrom("2026-01-15", "2026-02-03")).toBe("2025-12-01");
  });

  it("compares month to date with the same days of the previous month", () => {
    expect(previousMonthToDate("2026-10-27")).toEqual({ from: "2026-09-01", to: "2026-09-27" });
    expect(previousMonthToDate("2026-03-31")).toEqual({ from: "2026-02-01", to: "2026-02-28" });
    expect(previousMonthToDate("2026-01-05")).toEqual({ from: "2025-12-01", to: "2025-12-05" });
  });

  it("chooses the granularity from the length", () => {
    expect(autoGranularity("2026-10-01", "2026-10-31")).toBe("day");
    expect(autoGranularity("2026-01-01", "2026-10-31")).toBe("week");
    expect(autoGranularity("2024-01-01", "2026-10-31")).toBe("month");
  });

  it("starts weeks on Monday and months on the 1st", () => {
    expect(bucketStart("2026-10-18", "week")).toBe("2026-10-12");
    expect(bucketStart("2026-10-19", "week")).toBe("2026-10-19");
    expect(bucketStart("2026-10-19", "month")).toBe("2026-10-01");
  });

  it("fills empty buckets", () => {
    const series = timeSeries(
      [rec("2026-10-02", { eu: 1, re: 2 })],
      "2026-10-01",
      "2026-10-03",
      "day",
      ALL,
    );
    expect(series.map((b) => [b.start, b.sums.royalty])).toEqual([
      ["2026-10-01", 0],
      ["2026-10-02", 2],
      ["2026-10-03", 0],
    ]);
  });

  it("spans month boundaries", () => {
    const series = timeSeries([], "2025-11-15", "2026-02-03", "month", ALL);
    expect(series.map((b) => b.start)).toEqual([
      "2025-11-01",
      "2025-12-01",
      "2026-01-01",
      "2026-02-01",
    ]);
  });
});

describe("weekdayAverages", () => {
  it("averages over the days of the period", () => {
    // 2026-10-05 and 2026-10-12 are Mondays.
    const avg = weekdayAverages(
      [rec("2026-10-05", { re: 4 }), rec("2026-10-12", { re: 2 })],
      "2026-10-05",
      "2026-10-18",
      ALL,
    );
    expect(avg[0]).toBe(3);
    expect(avg[1]).toBe(0);
  });
});

describe("launchCurve", () => {
  it("accumulates units from the first sale", () => {
    const curve = launchCurve(
      [rec("2026-10-03", { pu: 2 }), rec("2026-10-01", { eu: 1 }), rec("2026-10-20", { eu: 5 })],
      "b1",
      3,
      ALL,
    );
    expect(curve).toEqual([1, 1, 3, 3]);
  });
});

describe("change", () => {
  it("returns null without a base", () => {
    expect(change(5, 0)).toBeNull();
    expect(change(0, 0)).toBe(0);
    expect(change(15, 10)).toBe(50);
  });
});

describe("coveredDays", () => {
  const recs = [
    rec("2026-10-05", { a: "main" }),
    rec("2026-10-20", { a: "main", book: "b2" }),
    rec("2026-10-25", { a: "secondary" }),
  ];

  it("ends on the last reported day, not on today", () => {
    expect(coveredDays(recs, "main", "2026-10-01", "2026-10-31")).toBe(16);
  });

  it("starts on the first report when the period begins earlier", () => {
    expect(coveredDays(recs, "main", "2026-01-01", "2026-10-31")).toBe(16);
    expect(coveredDays(recs, "main", "2026-10-10", "2026-10-31")).toBe(11);
  });

  it("reads the account scope and ignores days after the period", () => {
    expect(coveredDays(recs, "all", "2026-10-01", "2026-10-31")).toBe(21);
    expect(coveredDays(recs, "all", "2026-10-01", "2026-10-20")).toBe(16);
  });

  it("is zero without reports in the period", () => {
    expect(coveredDays(recs, "main", "2026-09-01", "2026-09-30")).toBe(0);
    expect(coveredDays([], "all", "2026-10-01", "2026-10-31")).toBe(0);
  });
});

describe("payload", () => {
  it("round-trips through the gzip fragment", async () => {
    const payload = {
      v: 1,
      kind: "sales",
      currency: "EUR",
      from: "2025-10-01",
      to: "2026-10-20",
      rows: [
        [
          "2026-10-01",
          "Amazon.it",
          "DIGITAL=B0GH15W51H:PRINT=B0GJ2YMP9F::",
          1,
          0,
          0,
          426,
          3.2,
          2.8,
          0,
          0,
          0.4,
        ],
      ],
    };
    const decoded = salesPayloadSchema.parse(
      await decodeSalesHash(`#${await encodeSalesHash(payload)}`),
    );
    expect(decoded.rows[0][6]).toBe(426);
  });

  it("accepts the negative units of a return", () => {
    const result = salesPayloadSchema.safeParse({
      v: 1,
      kind: "sales",
      currency: "EUR",
      from: "2026-11-01",
      to: "2026-11-09",
      rows: [["2026-11-08", "Amazon.com", "PRINT=B0ABCDEFGH::", 0, -1, 0, 0, -3.1, 0, -3.1, 0, 0]],
    });
    expect(result.success).toBe(true);
  });

  it("rejects an inverted range", () => {
    const result = salesPayloadSchema.safeParse({
      v: 1,
      kind: "sales",
      currency: "EUR",
      from: "2026-10-20",
      to: "2026-10-01",
      rows: [],
    });
    expect(result.success).toBe(false);
  });
});

describe("penNameSeries", () => {
  const authors: Record<string, string | null> = {
    a: "Rossella De Falco",
    b: "Dario Olivares",
    c: "Ilaria De Falco",
    d: null,
  };
  const records = [
    rec("2026-10-01", { book: "a", re: 10 }),
    rec("2026-10-02", { book: "b", re: 4 }),
    rec("2026-10-09", { book: "a", rp: 2 }),
    rec("2026-10-09", { book: "c", re: 1 }),
    rec("2026-10-10", { book: "d", re: 3 }),
  ];

  it("splits by pen name, largest first, unknown last", () => {
    const { groups, buckets } = penNameSeries(
      records,
      (b) => authors[b],
      "2026-10-01",
      "2026-10-11",
      "week",
      ALL,
    );
    expect(groups.map((g) => [g.name, g.sums.royalty])).toEqual([
      ["Rossella De Falco", 12],
      ["Dario Olivares", 4],
      ["Ilaria De Falco", 1],
      [NO_PEN_NAME, 3],
    ]);
    // Weeks of 28/9 and 5/10.
    expect(buckets.map((b) => b.sums.map((s) => s.royalty))).toEqual([
      [10, 4, 0, 0],
      [2, 0, 1, 3],
    ]);
  });

  it("sums the smaller pen names beyond the limit", () => {
    const { groups } = penNameSeries(
      records,
      (b) => authors[b],
      "2026-10-01",
      "2026-10-11",
      "month",
      ALL,
      2,
    );
    expect(groups.map((g) => [g.name, g.sums.royalty])).toEqual([
      ["Rossella De Falco", 12],
      [OTHER_PEN_NAMES, 5],
      [NO_PEN_NAME, 3],
    ]);
  });
});

describe("period Oggi", () => {
  const today = "2026-12-02";
  const state = { from: "2026-01-01", to: "2026-01-31" };

  it("comes first in the picker", () => {
    expect(SALES_PERIODS[0]).toEqual({ value: "today", label: "Oggi" });
  });

  it("covers today only and compares with yesterday", () => {
    const range = periodRange({ ...state, period: "today" }, today, "2020-01-01");
    expect(range).toEqual({ from: today, to: today });
    expect(comparisonRange("today", range, today)).toEqual({
      from: "2026-12-01",
      to: "2026-12-01",
    });
  });

  it("compares the first of the month with the last day of the previous one", () => {
    const range = periodRange({ ...state, period: "today" }, "2026-03-01", "2020-01-01");
    expect(comparisonRange("today", range, "2026-03-01")).toEqual({
      from: "2026-02-28",
      to: "2026-02-28",
    });
  });

  it("charts one day by day, in one bucket", () => {
    expect(autoGranularity(today, today)).toBe("day");
    const series = timeSeries([rec(today, { eu: 2, re: 5 })], today, today, "day", ALL);
    expect(series).toHaveLength(1);
    expect(series[0].sums.royalty).toBe(5);
  });

  it("keeps the other periods as they were", () => {
    expect(periodRange({ ...state, period: "mtd" }, today, "2020-01-01")).toEqual({
      from: "2026-12-01",
      to: today,
    });
    const range = periodRange({ ...state, period: "30d" }, today, "2020-01-01");
    expect(comparisonRange("30d", range, today)).toEqual(previousPeriod(range.from, range.to));
    expect(comparisonRange("mtd", range, today)).toEqual(previousMonthToDate(today));
    expect(
      periodRange({ period: "custom", from: "2026-02-10", to: "2026-02-01" }, today, ""),
    ).toEqual({ from: "2026-02-01", to: "2026-02-10" });
  });
});

describe("negativeMovements", () => {
  const sale = rec("2026-11-01", { eu: 3, re: 7.5, k: 100, rk: 0.4 });
  const ebookReturn = rec("2026-11-02", { eu: -1, re: -2.5 });
  // A paperback sold and an eBook returned on the same day and marketplace.
  const mixed = rec("2026-11-03", { m: "Amazon.com", eu: -1, re: -2, pu: 2, rp: 6 });
  const kenpReversal = rec("2026-11-04", { k: -50, rk: -0.2 });

  it("recognizes a row with anything below zero", () => {
    expect(isNegativeMovement(sale)).toBe(false);
    expect(isNegativeMovement(ebookReturn)).toBe(true);
    expect(isNegativeMovement(mixed)).toBe(true);
    expect(isNegativeMovement(kenpReversal)).toBe(true);
    expect(isNegativeMovement(rec("2026-11-05", { rh: -0.01 }))).toBe(true);
  });

  it("keeps only the returns, as positive amounts lost", () => {
    const out = negativeMovements([sale, ebookReturn, mixed, kenpReversal]);
    expect(out.map((r) => r.d)).toEqual(["2026-11-02", "2026-11-03", "2026-11-04"]);
    // The paperback sale of the mixed row is dropped, the eBook return kept.
    expect(out[1]).toMatchObject({ m: "Amazon.com", eu: 1, re: 2, pu: 0, rp: 0 });
    const sums = sumRecords(out, ALL);
    expect(sums.units).toBe(2);
    expect(sums.kenp).toBe(50);
    expect(sums.royalty).toBeCloseTo(4.7);
  });

  it("does not change the records it reads", () => {
    negativeMovements([ebookReturn]);
    expect(ebookReturn.eu).toBe(-1);
  });

  it("follows the period, account, marketplace and book filters", () => {
    const out = negativeMovements([sale, ebookReturn, mixed, kenpReversal]);
    const filtered = filterRecords(out, {
      from: "2026-11-01",
      to: "2026-11-03",
      account: "all",
      markets: new Set(["Amazon.it"]),
      book: null,
    });
    expect(filtered).toHaveLength(1);
    expect(sumRecords(filtered, new Set(["ebook"] as const)).royalty).toBe(2.5);
  });
});

describe("topBookShares", () => {
  const books = ["b1", "b2", "b3", "b4", "b5", "b6", "b7"];
  // b1 earns 7 €, b2 6 € … b7 1 €.
  const records = books.map((book, i) => rec("2025-01-01", { book, re: 7 - i, eu: 1 }));

  it("keeps the five best books and sums the rest in Altri", () => {
    const { slices, total, negativeRest } = topBookShares(records, ALL, "royalty");
    expect(slices.map((s) => s.key)).toEqual(["b1", "b2", "b3", "b4", "b5", OTHER_BOOKS_KEY]);
    expect(slices.at(-1)!.value).toBe(3);
    expect(total).toBe(28);
    expect(slices[0].share).toBeCloseTo(7 / 28);
    expect(slices.reduce((sum, s) => sum + s.share, 0)).toBeCloseTo(1);
    expect(negativeRest).toBe(0);
  });

  it("follows the measure", () => {
    const byKenp = [
      rec("2025-01-01", { book: "a", k: 10, re: 1 }),
      rec("2025-01-01", { book: "b", k: 50 }),
    ];
    expect(topBookShares(byKenp, ALL, "kenp").slices.map((s) => s.key)).toEqual(["b", "a"]);
    expect(topBookShares(byKenp, ALL, "royalty").slices.map((s) => s.key)).toEqual(["a"]);
  });

  it("leaves Altri out when five books or fewer sold", () => {
    const { slices } = topBookShares(records.slice(0, 3), ALL, "units");
    expect(slices.map((s) => s.key)).toEqual(["b1", "b2", "b3"]);
    expect(slices.every((s) => s.share === 1 / 3)).toBe(true);
  });

  it("keeps net negative books out of the pie and reports them", () => {
    const withReturns = [
      rec("2025-01-01", { book: "good", eu: 4 }),
      rec("2025-01-01", { book: "returned", eu: -2 }),
      rec("2025-01-01", { book: "zero", eu: 0 }),
    ];
    const { slices, total, negativeRest } = topBookShares(withReturns, ALL, "units");
    expect(slices.map((s) => s.key)).toEqual(["good"]);
    expect(total).toBe(4);
    expect(negativeRest).toBe(-2);
  });

  it("counts only the positive rest in Altri", () => {
    const many = [
      ...records.slice(0, 5),
      rec("2025-01-01", { book: "x", re: 2 }),
      rec("2025-01-01", { book: "y", re: -1 }),
    ];
    const { slices, negativeRest } = topBookShares(many, ALL, "royalty");
    expect(slices.at(-1)).toMatchObject({ key: OTHER_BOOKS_KEY, value: 2 });
    expect(negativeRest).toBe(-1);
  });

  it("is empty without positive values", () => {
    expect(topBookShares([], ALL, "royalty")).toEqual({ slices: [], total: 0, negativeRest: 0 });
  });

  it("respects the selected sources", () => {
    const mixed = [
      rec("2025-01-01", { book: "e", re: 5 }),
      rec("2025-01-01", { book: "p", rp: 9 }),
    ];
    expect(
      topBookShares(mixed, new Set(["ebook"] as const), "royalty").slices.map((s) => s.key),
    ).toEqual(["e"]);
  });
});

describe("sourceShares", () => {
  const sums = sumRecords(
    [rec("2025-01-01", { eu: 3, pu: 1, hu: -1, k: 500, re: 6, rp: 3, rh: -2, rk: 1 })],
    ALL,
  );

  it("splits royalty across the four sources, negatives out of the pie", () => {
    const { slices, total } = sourceShares(sums, ALL, "royalty");
    expect(slices.map((s) => s.key)).toEqual(["ebook", "paperback", "hardcover", "kenp"]);
    expect(total).toBe(10);
    expect(slices[0].share).toBeCloseTo(0.6);
    expect(slices[2]).toMatchObject({ value: -2, share: 0, negative: true });
  });

  it("splits copies across the three formats only", () => {
    const { slices, total } = sourceShares(sums, ALL, "units");
    expect(slices.map((s) => s.key)).toEqual(["ebook", "paperback", "hardcover"]);
    expect(total).toBe(4);
  });

  it("has KENP alone for pages, and follows the source filter", () => {
    expect(sourceShares(sums, ALL, "kenp").slices).toEqual([
      { key: "kenp", value: 500, share: 1, negative: false },
    ]);
    expect(metricSources(new Set(["paperback", "kenp"] as const), "units")).toEqual(["paperback"]);
    expect(metricOf(sums, "units")).toBe(3);
  });
});
