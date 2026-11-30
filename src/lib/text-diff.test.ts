import { describe, expect, it } from "vitest";

import {
  compareDocuments,
  DEFAULT_DIFF_OPTIONS,
  type DiffOptions,
  diffOps,
  formatInline,
  inlineDiff,
} from "./text-diff";

const options = (overrides: Partial<DiffOptions> = {}): DiffOptions => ({
  ...DEFAULT_DIFF_OPTIONS,
  ...overrides,
});

describe("diffOps", () => {
  it("finds a shortest edit script", () => {
    expect(diffOps([1, 2, 3], [1, 2, 3])).toEqual([0, 0, 0]);
    expect(diffOps([1, 2, 3], [1, 3])).toEqual([0, -1, 0]);
    expect(diffOps([1, 3], [1, 2, 3])).toEqual([0, 1, 0]);
    expect(diffOps([], [1, 2])).toEqual([1, 1]);
    const ops = diffOps([1, 2, 3, 4, 5], [1, 9, 3, 5, 6]);
    expect(ops.filter((op) => op === 0)).toHaveLength(3);
    expect(ops.filter((op) => op !== 0)).toHaveLength(4);
  });
});

describe("inlineDiff", () => {
  it("marks changed words and merges changes split only by spaces", () => {
    const groups = inlineDiff(
      "Il porto era una macchia grigia.",
      "Il porto era un'ombra scura.",
      options(),
    );
    expect(formatInline(groups)).toBe("Il porto era [-una macchia grigia-]{+un'ombra scura+}.");
  });

  it("can ignore case and typography", () => {
    const groups = inlineDiff("«Chi l'ha trovata?»", "“chi l’ha trovata?”", {
      ...options(),
      ignoreCase: true,
      ignoreTypography: true,
    });
    expect(groups.every((group) => group.equal)).toBe(true);
  });

  it("works by character", () => {
    const groups = inlineDiff("tre giorni", "trenta giorni", options({ granularity: "char" }));
    expect(formatInline(groups)).toBe("tre{+nta+} giorni");
  });
});

describe("compareDocuments", () => {
  const before = [
    "Capitolo 1",
    "La pioggia cadeva su Genova da tre giorni.",
    "",
    "Aprì la finestra.",
    "Il caffè era freddo da un'ora.",
    "Capitolo 2",
  ];
  const after = [
    "Capitolo 1",
    "La pioggia cadeva su Genova da quattro giorni.",
    "Aprì la finestra.  ",
    "Sul tavolo, una busta senza francobollo.",
    "Capitolo 2",
    "La villa sorgeva sopra Nervi.",
  ];

  it("pairs edited paragraphs and keeps unrelated ones apart", () => {
    const { rows, stats } = compareDocuments(before, after);
    expect(rows.map((row) => row.kind)).toEqual([
      "equal",
      "changed",
      "equal",
      "removed",
      "added",
      "equal",
      "added",
    ]);
    expect(stats).toEqual({ changed: 1, added: 2, removed: 1, wordsAdded: 12, wordsRemoved: 8 });
    const changed = rows[1];
    expect(changed.kind === "changed" && formatInline(changed.groups)).toBe(
      "La pioggia cadeva su Genova da [-tre-]{+quattro+} giorni.",
    );
  });

  it("counts whitespace and empty paragraphs when asked", () => {
    const { stats } = compareDocuments(before, after, options({ ignoreWhitespace: false }));
    expect(stats.removed + stats.changed).toBeGreaterThan(2);
  });

  it("reports identical documents as equal", () => {
    const { rows, stats } = compareDocuments(before, [...before]);
    expect(rows.every((row) => row.kind === "equal")).toBe(true);
    expect(stats).toEqual({ changed: 0, added: 0, removed: 0, wordsAdded: 0, wordsRemoved: 0 });
  });

  it("stays fast on a novel-sized document", () => {
    const words = "il la di che non era una casa notte mare porto vento sera luce voce".split(" ");
    let seed = 7;
    const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    const a = Array.from({ length: 4000 }, () =>
      Array.from({ length: 40 }, () => words[Math.floor(random() * words.length)]).join(" "),
    );
    const b = [...a];
    for (let t = 0; t < 200; t++) b[Math.floor(random() * b.length)] += " aggiunta";
    const started = performance.now();
    const { stats } = compareDocuments(a, b);
    expect(performance.now() - started).toBeLessThan(2000);
    expect(stats.changed).toBeGreaterThan(150);
    expect(stats.added + stats.removed).toBe(0);
  });
});
