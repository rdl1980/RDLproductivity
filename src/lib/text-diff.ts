/**
 * Compares two versions of a document paragraph by paragraph, then word by
 * word (or character by character) inside the paragraphs that changed.
 */

export type DiffOptions = {
  granularity: "word" | "char";
  ignoreWhitespace: boolean;
  ignoreCase: boolean;
  /** Treats ’/', “”«»/", —/- and …/... as equal. */
  ignoreTypography: boolean;
};

export const DEFAULT_DIFF_OPTIONS: DiffOptions = {
  granularity: "word",
  ignoreWhitespace: true,
  ignoreCase: false,
  ignoreTypography: false,
};

export type InlineGroup =
  { equal: true; a: string; b: string } | { equal: false; removed: string; added: string };

/** `a` and `b` are paragraph indexes in the old and new version. */
export type DiffRow =
  | { kind: "equal"; a: number; b: number }
  | { kind: "removed"; a: number }
  | { kind: "added"; b: number }
  | { kind: "changed"; a: number; b: number; groups: InlineGroup[] };

export type DiffStats = {
  changed: number;
  added: number;
  removed: number;
  wordsAdded: number;
  wordsRemoved: number;
};

export type DiffResult = { rows: DiffRow[]; stats: DiffStats };

// ---- Myers diff on integer sequences ----

/** Above this many edits the diff gives up and replaces the whole middle. */
const MAX_EDITS = 3000;

/** One operation per step: 0 = kept, -1 = only in `a`, 1 = only in `b`. */
export function diffOps(a: readonly number[], b: readonly number[]): number[] {
  let start = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) start++;
  let endA = a.length;
  let endB = b.length;
  while (endA > start && endB > start && a[endA - 1] === b[endB - 1]) {
    endA--;
    endB--;
  }
  return [
    ...new Array<number>(start).fill(0),
    ...myers(a.slice(start, endA), b.slice(start, endB)),
    ...new Array<number>(a.length - endA).fill(0),
  ];
}

function myers(a: readonly number[], b: readonly number[]): number[] {
  const n = a.length;
  const m = b.length;
  if (n === 0) return new Array<number>(m).fill(1);
  if (m === 0) return new Array<number>(n).fill(-1);
  const max = n + m;
  const offset = max + 1;
  const v = new Int32Array(2 * max + 3);
  const trace: Int32Array[] = [];
  for (let d = 0; d <= max; d++) {
    if (d > MAX_EDITS) return [...new Array<number>(n).fill(-1), ...new Array<number>(m).fill(1)];
    trace.push(v.slice(offset - d - 1, offset + d + 2));
    for (let k = -d; k <= d; k += 2) {
      let x =
        k === -d || (k !== d && v[offset + k - 1] < v[offset + k + 1])
          ? v[offset + k + 1]
          : v[offset + k - 1] + 1;
      let y = x - k;
      while (x < n && y < m && a[x] === b[y]) {
        x++;
        y++;
      }
      v[offset + k] = x;
      if (x >= n && y >= m) return backtrack(trace, n, m);
    }
  }
  return [];
}

function backtrack(trace: Int32Array[], n: number, m: number): number[] {
  let x = n;
  let y = m;
  const ops: number[] = [];
  for (let d = trace.length - 1; d > 0; d--) {
    const v = trace[d];
    const base = d + 1;
    const k = x - y;
    const prevK = k === -d || (k !== d && v[k - 1 + base] < v[k + 1 + base]) ? k + 1 : k - 1;
    const prevX = v[prevK + base];
    const prevY = prevX - prevK;
    while (x > prevX && y > prevY) {
      ops.push(0);
      x--;
      y--;
    }
    ops.push(x === prevX ? 1 : -1);
    x = prevX;
    y = prevY;
  }
  while (x > 0 && y > 0) {
    ops.push(0);
    x--;
    y--;
  }
  return ops.reverse();
}

// ---- Normalisation ----

const TOKEN_RE = /[\p{L}\p{N}\p{M}]+|\s+|[^\s\p{L}\p{N}\p{M}]/gu;
const WORD_RE = /[\p{L}\p{N}]+/gu;

export function countWords(text: string): number {
  return text.match(WORD_RE)?.length ?? 0;
}

function normalizeTypography(text: string): string {
  return text
    .replace(/[’‘‚′`]/g, "'")
    .replace(/[“”„«»″]/g, '"')
    .replace(/[–—]/g, "-")
    .replace(/…/g, "...")
    .replace(/ /g, " ");
}

function paragraphKey(text: string, options: DiffOptions): string {
  if (options.ignoreTypography) text = normalizeTypography(text);
  if (options.ignoreWhitespace) text = text.replace(/\s+/g, " ").trim();
  if (options.ignoreCase) text = text.toLowerCase();
  return text;
}

function tokenKey(token: string, options: DiffOptions): string {
  if (options.ignoreWhitespace && /^\s+$/.test(token)) return " ";
  if (options.ignoreTypography) token = normalizeTypography(token);
  if (options.ignoreCase) token = token.toLowerCase();
  return token;
}

function toIds<T>(a: readonly T[], b: readonly T[], key: (item: T) => string) {
  const ids = new Map<string, number>();
  const id = (item: T) => {
    const k = key(item);
    let value = ids.get(k);
    if (value === undefined) {
      value = ids.size;
      ids.set(k, value);
    }
    return value;
  };
  return [a.map(id), b.map(id)] as const;
}

/** The text shown for a paragraph (trimmed when whitespace is ignored). */
export function displayText(text: string, options: DiffOptions): string {
  return options.ignoreWhitespace ? text.trim() : text;
}

// ---- Inside a paragraph ----

export function inlineDiff(a: string, b: string, options: DiffOptions): InlineGroup[] {
  const tokenize = (text: string) =>
    options.granularity === "char" ? Array.from(text) : (text.match(TOKEN_RE) ?? []);
  const tokensA = tokenize(a);
  const tokensB = tokenize(b);
  const [idsA, idsB] = toIds(tokensA, tokensB, (token) => tokenKey(token, options));

  // kind: 0 kept, -1 removed, 1 added, 2 kept but absorbed into a change
  const runs: { kind: number; a: string; b: string }[] = [];
  let i = 0;
  let j = 0;
  for (const op of diffOps(idsA, idsB)) {
    let last = runs[runs.length - 1];
    if (!last || last.kind !== op) {
      last = { kind: op, a: "", b: "" };
      runs.push(last);
    }
    if (op === 0) {
      last.a += tokensA[i++];
      last.b += tokensB[j++];
    } else if (op === -1) last.a += tokensA[i++];
    else last.b += tokensB[j++];
  }

  // A short kept stretch between two changes reads better as part of one change.
  for (let r = 1; r < runs.length - 1; r++) {
    const run = runs[r];
    if (run.kind !== 0 || runs[r - 1].kind === 0 || runs[r + 1].kind === 0) continue;
    const small = options.granularity === "char" ? run.a.length <= 2 : /^\s*$/.test(run.a);
    if (small) run.kind = 2;
  }

  const groups: InlineGroup[] = [];
  for (const run of runs) {
    if (run.kind === 0) {
      groups.push({ equal: true, a: run.a, b: run.b });
      continue;
    }
    let group = groups[groups.length - 1];
    if (!group || group.equal) {
      group = { equal: false, removed: "", added: "" };
      groups.push(group);
    }
    if (run.kind === -1 || run.kind === 2) group.removed += run.a;
    if (run.kind === 1 || run.kind === 2) group.added += run.b;
  }
  return groups;
}

// ---- Pairing changed paragraphs ----

type WordBag = { words: Map<string, number>; size: number };

function wordBag(text: string): WordBag {
  const words = new Map<string, number>();
  for (const word of text.toLowerCase().match(WORD_RE) ?? []) {
    words.set(word, (words.get(word) ?? 0) + 1);
  }
  let size = 0;
  for (const count of words.values()) size += count;
  return { words, size };
}

/** Dice coefficient on the words of two paragraphs (0–1). */
export function similarity(x: WordBag, y: WordBag): number {
  if (x.size + y.size === 0) return 1;
  const [small, big] = x.words.size < y.words.size ? [x.words, y.words] : [y.words, x.words];
  let common = 0;
  for (const [word, count] of small) common += Math.min(count, big.get(word) ?? 0);
  return (2 * common) / (x.size + y.size);
}

const PAIR_THRESHOLD = 0.3;
const MAX_PAIRING_CELLS = 40_000;

type PendingRow =
  | { kind: "equal"; a: number; b: number }
  | { kind: "removed"; a: number }
  | { kind: "added"; b: number }
  | { kind: "changed"; a: number; b: number };

/**
 * Within a block of removed and added paragraphs, pairs the similar ones (in
 * order, maximising total similarity) so they show as edited paragraphs.
 */
function alignBlock(
  removed: number[],
  added: number[],
  textA: readonly string[],
  textB: readonly string[],
): PendingRow[] {
  const k = removed.length;
  const m = added.length;
  if (k === 0) return added.map((b) => ({ kind: "added", b }));
  if (m === 0) return removed.map((a) => ({ kind: "removed", a }));
  const bagsA = removed.map((a) => wordBag(textA[a]));
  const bagsB = added.map((b) => wordBag(textB[b]));

  if (k * m > MAX_PAIRING_CELLS) {
    const rows: PendingRow[] = [];
    const pairs = Math.min(k, m);
    for (let t = 0; t < pairs; t++) {
      if (similarity(bagsA[t], bagsB[t]) >= PAIR_THRESHOLD) {
        rows.push({ kind: "changed", a: removed[t], b: added[t] });
      } else rows.push({ kind: "removed", a: removed[t] }, { kind: "added", b: added[t] });
    }
    for (let t = pairs; t < k; t++) rows.push({ kind: "removed", a: removed[t] });
    for (let t = pairs; t < m; t++) rows.push({ kind: "added", b: added[t] });
    return rows;
  }

  const sim: Float64Array[] = [];
  const best: Float64Array[] = [];
  for (let i = 0; i <= k; i++) {
    sim.push(new Float64Array(m + 1));
    best.push(new Float64Array(m + 1));
  }
  for (let i = 1; i <= k; i++) {
    for (let j = 1; j <= m; j++) {
      const s = similarity(bagsA[i - 1], bagsB[j - 1]);
      sim[i][j] = s;
      let value = Math.max(best[i - 1][j], best[i][j - 1]);
      if (s >= PAIR_THRESHOLD) value = Math.max(value, best[i - 1][j - 1] + s);
      best[i][j] = value;
    }
  }
  const reversed: PendingRow[] = [];
  let i = k;
  let j = m;
  while (i > 0 || j > 0) {
    if (
      i > 0 &&
      j > 0 &&
      sim[i][j] >= PAIR_THRESHOLD &&
      best[i][j] === best[i - 1][j - 1] + sim[i][j]
    ) {
      reversed.push({ kind: "changed", a: removed[--i], b: added[--j] });
    } else if (j > 0 && (i === 0 || best[i][j] === best[i][j - 1])) {
      reversed.push({ kind: "added", b: added[--j] });
    } else reversed.push({ kind: "removed", a: removed[--i] });
  }
  return reversed.reverse();
}

// ---- Whole documents ----

export function compareDocuments(
  textA: readonly string[],
  textB: readonly string[],
  options: DiffOptions = DEFAULT_DIFF_OPTIONS,
): DiffResult {
  // With whitespace ignored, empty paragraphs don't count.
  const kept = (texts: readonly string[]) =>
    texts.flatMap((text, index) => (options.ignoreWhitespace && !text.trim() ? [] : [index]));
  const indexA = kept(textA);
  const indexB = kept(textB);
  const [idsA, idsB] = toIds(
    indexA.map((a) => textA[a]),
    indexB.map((b) => textB[b]),
    (text) => paragraphKey(text, options),
  );

  const pending: PendingRow[] = [];
  let x = 0;
  let y = 0;
  let removed: number[] = [];
  let added: number[] = [];
  const flush = () => {
    if (removed.length || added.length) pending.push(...alignBlock(removed, added, textA, textB));
    removed = [];
    added = [];
  };
  for (const op of diffOps(idsA, idsB)) {
    if (op === 0) {
      flush();
      pending.push({ kind: "equal", a: indexA[x++], b: indexB[y++] });
    } else if (op === -1) removed.push(indexA[x++]);
    else added.push(indexB[y++]);
  }
  flush();

  const stats: DiffStats = { changed: 0, added: 0, removed: 0, wordsAdded: 0, wordsRemoved: 0 };
  const rows: DiffRow[] = pending.map((row) => {
    if (row.kind === "changed") {
      const groups = inlineDiff(
        displayText(textA[row.a], options),
        displayText(textB[row.b], options),
        options,
      );
      if (groups.every((group) => group.equal)) return { kind: "equal", a: row.a, b: row.b };
      stats.changed++;
      for (const group of groups) {
        if (group.equal) continue;
        stats.wordsRemoved += countWords(group.removed);
        stats.wordsAdded += countWords(group.added);
      }
      return { ...row, groups };
    }
    if (row.kind === "removed") {
      stats.removed++;
      stats.wordsRemoved += countWords(textA[row.a]);
    } else if (row.kind === "added") {
      stats.added++;
      stats.wordsAdded += countWords(textB[row.b]);
    }
    return row;
  });
  return { rows, stats };
}

/** Plain-text rendering of an edited paragraph: [-removed-]{+added+}. */
export function formatInline(groups: readonly InlineGroup[]): string {
  return groups
    .map((group) =>
      group.equal
        ? group.b
        : (group.removed ? `[-${group.removed}-]` : "") + (group.added ? `{+${group.added}+}` : ""),
    )
    .join("");
}
