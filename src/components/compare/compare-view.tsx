"use client";

import {
  ArrowLeftRightIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  FileDiffIcon,
  PaperclipIcon,
  PrinterIcon,
  UploadIcon,
} from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { PageHeader } from "@/components/page-header";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { COMPARABLE_EXTENSIONS, DocumentReadError, extractParagraphs } from "@/lib/document-text";
import {
  compareDocuments,
  countWords,
  DEFAULT_DIFF_OPTIONS,
  type DiffOptions,
  type DiffRow,
  displayText,
  type InlineGroup,
} from "@/lib/text-diff";
import { cn } from "@/lib/utils";
import type { CompareCard } from "@/server/queries/compare";

type Side = "old" | "new";
type Source =
  | { status: "empty" }
  | { status: "loading"; name: string }
  | { status: "error"; name: string; message: string }
  | { status: "ready"; name: string; paragraphs: string[]; attachmentId?: string };

/** Unchanged paragraphs shown around each change when only changes are listed. */
const CONTEXT = 1;
/** Shorter runs of unchanged paragraphs are shown rather than folded. */
const MIN_FOLD = 3;

const number = new Intl.NumberFormat("it-IT");
const errorMessage = (error: unknown) =>
  error instanceof DocumentReadError
    ? error.message
    : error instanceof Error
      ? error.message
      : "Impossibile leggere il file.";

async function readLocalFile(file: File): Promise<Source> {
  try {
    const paragraphs = await extractParagraphs(file.name, new Uint8Array(await file.arrayBuffer()));
    return { status: "ready", name: file.name, paragraphs };
  } catch (error) {
    return { status: "error", name: file.name, message: errorMessage(error) };
  }
}

async function readAttachment(id: string, name: string): Promise<Source> {
  try {
    const response = await fetch(`/api/attachments/${id}?download`);
    if (!response.ok) throw new Error("Allegato non disponibile.");
    const bytes = new Uint8Array(await response.arrayBuffer());
    return {
      status: "ready",
      name,
      paragraphs: await extractParagraphs(name, bytes),
      attachmentId: id,
    };
  } catch (error) {
    return { status: "error", name, message: errorMessage(error) };
  }
}

export function CompareView({ card }: { card: CompareCard | null }) {
  const documents = useMemo(() => card?.documents ?? [], [card]);
  // From a card: the two most recent documents, older one as the original.
  const [initialPair] = useState(() =>
    documents.length >= 2 ? ([documents.at(-2)!, documents.at(-1)!] as const) : null,
  );
  const [sources, setSources] = useState<Record<Side, Source>>(() =>
    initialPair
      ? {
          old: { status: "loading", name: initialPair[0].name },
          new: { status: "loading", name: initialPair[1].name },
        }
      : { old: { status: "empty" }, new: { status: "empty" } },
  );
  const [options, setOptions] = useState<DiffOptions>(DEFAULT_DIFF_OPTIONS);
  const [view, setView] = useState<"side" | "unified">("side");
  const [onlyChanges, setOnlyChanges] = useState(true);

  const load = useCallback(async (side: Side, name: string, read: () => Promise<Source>) => {
    setSources((current) => ({ ...current, [side]: { status: "loading", name } }));
    const source = await read();
    setSources((current) => ({ ...current, [side]: source }));
  }, []);

  const loadAttachment = useCallback(
    (side: Side, id: string) => {
      const document = documents.find((d) => d.id === id);
      if (document) void load(side, document.name, () => readAttachment(id, document.name));
    },
    [documents, load],
  );

  useEffect(() => {
    if (!initialPair) return;
    let cancelled = false;
    const [before, after] = initialPair;
    void Promise.all([
      readAttachment(before.id, before.name),
      readAttachment(after.id, after.name),
    ]).then(([old, next]) => {
      // A file picked meanwhile wins over the default.
      if (cancelled) return;
      const untouched = (source: Source, name: string) =>
        source.status === "loading" && source.name === name;
      setSources((current) => ({
        old: untouched(current.old, before.name) ? old : current.old,
        new: untouched(current.new, after.name) ? next : current.new,
      }));
    });
    return () => {
      cancelled = true;
    };
  }, [initialPair]);

  /** Two files dropped together: the older one is the original. */
  function loadFiles(side: Side, files: File[]) {
    if (files.length >= 2) {
      const [older, newer] = files.slice(0, 2).sort((a, b) => a.lastModified - b.lastModified);
      void load("old", older.name, () => readLocalFile(older));
      void load("new", newer.name, () => readLocalFile(newer));
    } else if (files.length === 1) {
      void load(side, files[0].name, () => readLocalFile(files[0]));
    }
  }

  const result = useMemo(() => {
    const { old: before, new: after } = sources;
    if (before.status !== "ready" || after.status !== "ready") return null;
    return { before, after, ...compareDocuments(before.paragraphs, after.paragraphs, options) };
  }, [sources, options]);

  return (
    <main className="mx-auto flex w-full max-w-7xl flex-col gap-5 p-6">
      <PageHeader
        icon={FileDiffIcon}
        title="Confronta versioni"
        description={
          card ? (
            <>
              Allegati della card{" "}
              <Link
                href={`/boards/${card.boardId}?card=${card.id}`}
                className="font-medium text-foreground underline-offset-4 hover:underline"
              >
                {card.title}
              </Link>
              . Puoi anche usare un file dal computer.
            </>
          ) : (
            "Carica due versioni di un documento (.docx, .txt, .md) e guarda cosa è cambiato. I file restano nel browser: non vengono caricati."
          )
        }
      />

      <div className="grid items-stretch gap-3 md:grid-cols-[1fr_auto_1fr]">
        <SourcePicker
          label="Versione originale"
          source={sources.old}
          documents={documents}
          onFiles={(files) => loadFiles("old", files)}
          onAttachment={(id) => loadAttachment("old", id)}
        />
        <Button
          variant="outline"
          size="icon"
          className="self-center justify-self-center rounded-full"
          aria-label="Scambia le due versioni"
          disabled={
            (sources.old.status === "empty" && sources.new.status === "empty") ||
            sources.old.status === "loading" ||
            sources.new.status === "loading"
          }
          onClick={() => setSources((current) => ({ old: current.new, new: current.old }))}
        >
          <ArrowLeftRightIcon />
        </Button>
        <SourcePicker
          label="Versione nuova"
          source={sources.new}
          documents={documents}
          onFiles={(files) => loadFiles("new", files)}
          onAttachment={(id) => loadAttachment("new", id)}
        />
      </div>

      {result ? (
        <DiffResultView
          oldName={result.before.name}
          newName={result.after.name}
          oldText={result.before.paragraphs}
          newText={result.after.paragraphs}
          rows={result.rows}
          stats={result.stats}
          options={options}
          onOptions={setOptions}
          view={view}
          onView={setView}
          onlyChanges={onlyChanges}
          onOnlyChanges={setOnlyChanges}
        />
      ) : (
        <p className="rounded-lg border border-dashed p-8 text-center text-sm text-muted-foreground">
          Scegli le due versioni per vedere le differenze.
        </p>
      )}
    </main>
  );
}

function SourcePicker({
  label,
  source,
  documents,
  onFiles,
  onAttachment,
}: {
  label: string;
  source: Source;
  documents: CompareCard["documents"];
  onFiles: (files: File[]) => void;
  onAttachment: (id: string) => void;
}) {
  const input = useRef<HTMLInputElement>(null);
  const [over, setOver] = useState(false);
  const words =
    source.status === "ready"
      ? source.paragraphs.reduce((total, text) => total + countWords(text), 0)
      : 0;
  const paragraphs =
    source.status === "ready" ? source.paragraphs.filter((text) => text.trim()).length : 0;

  return (
    <section
      aria-label={label}
      className={cn(
        "flex min-h-32 flex-col gap-2 rounded-lg border border-dashed p-4 transition-colors",
        source.status === "ready" && "border-solid",
        over && "border-primary bg-accent/40",
      )}
      onDragOver={(event) => {
        if (!event.dataTransfer.types.includes("Files")) return;
        event.preventDefault();
        setOver(true);
      }}
      onDragLeave={() => setOver(false)}
      onDrop={(event) => {
        event.preventDefault();
        setOver(false);
        onFiles(Array.from(event.dataTransfer.files));
      }}
    >
      <span className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">
        {label}
      </span>
      <div className="flex min-h-10 flex-1 flex-col justify-center" aria-live="polite">
        {source.status === "empty" && (
          <span className="text-sm text-muted-foreground">
            Trascina qui un file oppure sceglilo.
          </span>
        )}
        {source.status !== "empty" && (
          <span className="truncate font-medium" title={source.name}>
            {source.name}
          </span>
        )}
        {source.status === "loading" && (
          <span className="text-sm text-muted-foreground">Lettura…</span>
        )}
        {source.status === "error" && (
          <span className="text-sm text-destructive">{source.message}</span>
        )}
        {source.status === "ready" && (
          <span className="text-sm text-muted-foreground">
            {number.format(paragraphs)} paragrafi · {number.format(words)} parole
          </span>
        )}
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <Button variant="secondary" size="sm" onClick={() => input.current?.click()}>
          <UploadIcon />
          Dal computer
        </Button>
        <input
          ref={input}
          type="file"
          hidden
          multiple
          accept={COMPARABLE_EXTENSIONS.join(",")}
          aria-label={`Scegli il file: ${label}`}
          onChange={(event) => {
            if (event.target.files) onFiles(Array.from(event.target.files));
            event.target.value = "";
          }}
        />
        {documents.length > 0 && (
          <Select
            value={source.status === "ready" ? (source.attachmentId ?? "") : ""}
            onValueChange={onAttachment}
          >
            <SelectTrigger size="sm" aria-label={`Allegato: ${label}`} className="max-w-64 min-w-0">
              <PaperclipIcon />
              <SelectValue placeholder="Allegato della card" />
            </SelectTrigger>
            <SelectContent>
              {documents.map((document) => (
                <SelectItem key={document.id} value={document.id}>
                  {document.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        )}
      </div>
    </section>
  );
}

function Toggle<T extends string>({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: T;
  options: { value: T; label: string }[];
  onChange: (value: T) => void;
}) {
  return (
    <div role="group" aria-label={label} className="inline-flex rounded-md border p-0.5">
      {options.map((option) => (
        <button
          key={option.value}
          type="button"
          aria-pressed={value === option.value}
          onClick={() => onChange(option.value)}
          className={cn(
            "rounded-[5px] px-2.5 py-1 text-sm transition-colors",
            value === option.value
              ? "bg-primary text-primary-foreground"
              : "text-muted-foreground hover:text-foreground",
          )}
        >
          {option.label}
        </button>
      ))}
    </div>
  );
}

function Check({
  checked,
  onChange,
  children,
  title,
}: {
  checked: boolean;
  onChange: (checked: boolean) => void;
  children: React.ReactNode;
  title?: string;
}) {
  return (
    <label className="inline-flex cursor-pointer items-center gap-2 text-sm" title={title}>
      <Checkbox checked={checked} onCheckedChange={(value) => onChange(value === true)} />
      {children}
    </label>
  );
}

type Item =
  | { type: "row"; row: DiffRow; change: number | null }
  | { type: "fold"; start: number; rows: DiffRow[] };

function DiffResultView({
  oldName,
  newName,
  oldText,
  newText,
  rows,
  stats,
  options,
  onOptions,
  view,
  onView,
  onlyChanges,
  onOnlyChanges,
}: {
  oldName: string;
  newName: string;
  oldText: string[];
  newText: string[];
  rows: DiffRow[];
  stats: ReturnType<typeof compareDocuments>["stats"];
  options: DiffOptions;
  onOptions: (options: DiffOptions) => void;
  view: "side" | "unified";
  onView: (view: "side" | "unified") => void;
  onlyChanges: boolean;
  onOnlyChanges: (value: boolean) => void;
}) {
  const [expanded, setExpanded] = useState<Set<number>>(new Set());
  const [current, setCurrent] = useState(-1);
  const container = useRef<HTMLDivElement>(null);
  const total = stats.changed + stats.added + stats.removed;

  // Reset folds and position whenever the comparison changes.
  const [lastRows, setLastRows] = useState(rows);
  if (lastRows !== rows) {
    setLastRows(rows);
    setExpanded(new Set());
    setCurrent(-1);
  }

  const items = useMemo(() => {
    const changed = rows.map((row) => row.kind !== "equal");
    const visible = rows.map(
      (_, i) =>
        !onlyChanges || changed.slice(Math.max(0, i - CONTEXT), i + CONTEXT + 1).some(Boolean),
    );
    const out: Item[] = [];
    let change = 0;
    for (let i = 0; i < rows.length;) {
      if (visible[i] || expanded.has(i)) {
        out.push({ type: "row", row: rows[i], change: changed[i] ? change++ : null });
        i++;
        continue;
      }
      let j = i;
      while (j < rows.length && !visible[j]) j++;
      if (j - i < MIN_FOLD) {
        for (let t = i; t < j; t++) out.push({ type: "row", row: rows[t], change: null });
      } else out.push({ type: "fold", start: i, rows: rows.slice(i, j) });
      i = j;
    }
    return out;
  }, [rows, onlyChanges, expanded]);

  const go = useCallback(
    (delta: number) => {
      if (total === 0) return;
      const next = current < 0 ? (delta > 0 ? 0 : total - 1) : (current + delta + total) % total;
      setCurrent(next);
      container.current
        ?.querySelector(`[data-change="${next}"]`)
        ?.scrollIntoView({ block: "center", behavior: "smooth" });
    },
    [current, total],
  );

  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      if (event.ctrlKey || event.metaKey || event.altKey) return;
      const target = event.target as HTMLElement;
      if (target.closest("input, textarea, select, [contenteditable], [role=dialog]")) return;
      if (event.key === "n" || event.key === "N") go(1);
      else if (event.key === "p" || event.key === "P") go(-1);
    }
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [go]);

  const set = (patch: Partial<DiffOptions>) => onOptions({ ...options, ...patch });
  const text = (side: "a" | "b", index: number) =>
    displayText(side === "a" ? oldText[index] : newText[index], options);

  return (
    <section aria-label="Differenze" className="flex flex-col gap-3">
      <div className="sticky top-(--header-height) z-10 -mx-2 flex flex-wrap items-center gap-x-4 gap-y-2 border-b bg-background/95 px-2 py-2 backdrop-blur print:hidden">
        <Toggle
          label="Vista"
          value={view}
          onChange={onView}
          options={[
            { value: "side", label: "Affiancata" },
            { value: "unified", label: "Unica" },
          ]}
        />
        <Toggle
          label="Dettaglio"
          value={options.granularity}
          onChange={(granularity) => set({ granularity })}
          options={[
            { value: "word", label: "Parole" },
            { value: "char", label: "Caratteri" },
          ]}
        />
        <Check checked={onlyChanges} onChange={onOnlyChanges}>
          Solo modifiche
        </Check>
        <Check
          checked={options.ignoreWhitespace}
          onChange={(ignoreWhitespace) => set({ ignoreWhitespace })}
        >
          Ignora spazi e righe vuote
        </Check>
        <Check checked={options.ignoreCase} onChange={(ignoreCase) => set({ ignoreCase })}>
          Ignora maiuscole
        </Check>
        <Check
          checked={options.ignoreTypography}
          onChange={(ignoreTypography) => set({ ignoreTypography })}
          title="Considera uguali ’ e ', « » e “ ” e &quot;, — e -, … e ..."
        >
          Ignora tipografia
        </Check>
        <div className="ml-auto flex items-center gap-1">
          <Button
            variant="outline"
            size="icon"
            className="size-8"
            aria-label="Modifica precedente (P)"
            disabled={total === 0}
            onClick={() => go(-1)}
          >
            <ChevronLeftIcon />
          </Button>
          <span className="min-w-20 text-center text-sm text-muted-foreground tabular-nums">
            {total === 0
              ? "–"
              : current < 0
                ? `${number.format(total)} modifiche`
                : `${current + 1} / ${number.format(total)}`}
          </span>
          <Button
            variant="outline"
            size="icon"
            className="size-8"
            aria-label="Modifica successiva (N)"
            disabled={total === 0}
            onClick={() => go(1)}
          >
            <ChevronRightIcon />
          </Button>
          <Button variant="ghost" size="sm" onClick={() => window.print()}>
            <PrinterIcon />
            Stampa
          </Button>
        </div>
      </div>

      <div className="flex flex-wrap gap-2 text-sm" data-testid="diff-summary">
        <Chip>
          <b>{number.format(total)}</b> {total === 1 ? "paragrafo cambiato" : "paragrafi cambiati"}
        </Chip>
        <Chip>
          <b>{number.format(stats.changed)}</b> modificati
        </Chip>
        <Chip tone="added">
          <b>{number.format(stats.added)}</b> aggiunti
        </Chip>
        <Chip tone="removed">
          <b>{number.format(stats.removed)}</b> eliminati
        </Chip>
        <Chip tone="added">
          +<b>{number.format(stats.wordsAdded)}</b> parole
        </Chip>
        <Chip tone="removed">
          −<b>{number.format(stats.wordsRemoved)}</b> parole
        </Chip>
      </div>

      {total === 0 ? (
        <p className="rounded-lg border p-8 text-center text-sm text-muted-foreground">
          Nessuna differenza di testo tra le due versioni.
        </p>
      ) : (
        <>
          <p className="text-xs text-muted-foreground print:hidden">
            <Removed>testo tolto</Removed> <Added>testo aggiunto</Added> · usa{" "}
            <kbd className="rounded border px-1">N</kbd> e{" "}
            <kbd className="rounded border px-1">P</kbd> per passare da una modifica all’altra
          </p>
          <div ref={container} className="overflow-hidden rounded-lg border bg-card">
            <div
              className={cn(
                "grid border-b bg-muted/60 text-xs font-semibold tracking-wide text-muted-foreground uppercase",
                view === "side" ? "grid-cols-[2.75rem_1fr_2.75rem_1fr]" : "grid-cols-[3.5rem_1fr]",
              )}
            >
              <span />
              <span className={cn("truncate px-2 py-2", view === "side" && "border-r")}>
                {view === "side" ? oldName : `${oldName} → ${newName}`}
              </span>
              {view === "side" && (
                <>
                  <span />
                  <span className="truncate px-2 py-2">{newName}</span>
                </>
              )}
            </div>
            {items.map((item) =>
              item.type === "fold" ? (
                <button
                  key={`fold-${item.start}`}
                  type="button"
                  className="block w-full border-y bg-muted/40 py-1.5 text-center text-xs text-muted-foreground hover:text-foreground print:hidden"
                  onClick={() =>
                    setExpanded((current) => {
                      const next = new Set(current);
                      for (let i = 0; i < item.rows.length; i++) next.add(item.start + i);
                      return next;
                    })
                  }
                >
                  ⋯ {number.format(item.rows.length)} paragrafi uguali — mostra
                </button>
              ) : (
                <Row
                  key={rowKey(item.row)}
                  row={item.row}
                  change={item.change}
                  focused={item.change !== null && item.change === current}
                  view={view}
                  text={text}
                />
              ),
            )}
          </div>
        </>
      )}
    </section>
  );
}

function rowKey(row: DiffRow) {
  return `${row.kind}-${"a" in row ? row.a : ""}-${"b" in row ? row.b : ""}`;
}

function Chip({ tone, children }: { tone?: "added" | "removed"; children: React.ReactNode }) {
  return (
    <span
      className={cn(
        "rounded-full border px-2.5 py-0.5 tabular-nums",
        tone === "added" &&
          "border-transparent bg-green-100 text-green-800 dark:bg-green-500/15 dark:text-green-300",
        tone === "removed" &&
          "border-transparent bg-red-100 text-red-800 dark:bg-red-500/15 dark:text-red-300",
      )}
    >
      {children}
    </span>
  );
}

function Removed({ children }: { children: React.ReactNode }) {
  return (
    <del className="rounded-sm bg-red-200/80 px-px text-red-900 decoration-red-900/50 dark:bg-red-500/30 dark:text-red-100">
      {children}
    </del>
  );
}

function Added({ children }: { children: React.ReactNode }) {
  return (
    <ins className="rounded-sm bg-green-200/80 px-px text-green-900 no-underline dark:bg-green-500/30 dark:text-green-100">
      {children}
    </ins>
  );
}

function Inline({ groups, side }: { groups: InlineGroup[]; side: "a" | "b" | "both" }) {
  return groups.map((group, i) =>
    group.equal ? (
      <span key={i}>{side === "a" ? group.a : group.b}</span>
    ) : (
      <span key={i}>
        {side !== "b" && group.removed && <Removed>{group.removed}</Removed>}
        {side !== "a" && group.added && <Added>{group.added}</Added>}
      </span>
    ),
  );
}

const cellClass =
  "min-h-[1.6em] px-2 py-1.5 font-serif text-[15.5px] leading-relaxed break-words whitespace-pre-wrap";
const numClass = "pt-2 pr-2 text-right text-[11px] text-muted-foreground tabular-nums select-none";
const hatched = "bg-[repeating-linear-gradient(45deg,transparent_0_6px,var(--muted)_6px_7px)]";

function Row({
  row,
  change,
  focused,
  view,
  text,
}: {
  row: DiffRow;
  change: number | null;
  focused: boolean;
  view: "side" | "unified";
  text: (side: "a" | "b", index: number) => string;
}) {
  const rowClass = cn(
    "grid border-t border-border/50 first:border-t-0",
    row.kind === "changed" && "border-l-[3px] border-l-amber-500",
    focused && "outline-2 -outline-offset-2 outline-primary",
  );
  const data = change !== null ? { "data-change": change } : {};
  const removedBg = "bg-red-50 dark:bg-red-500/10";
  const addedBg = "bg-green-50 dark:bg-green-500/10";

  if (view === "side") {
    const left =
      row.kind === "changed" ? (
        <Inline groups={row.groups} side="a" />
      ) : row.kind === "added" ? null : (
        text("a", row.a)
      );
    const right =
      row.kind === "changed" ? (
        <Inline groups={row.groups} side="b" />
      ) : row.kind === "removed" ? null : (
        text("b", row.b)
      );
    return (
      <div {...data} className={cn(rowClass, "grid-cols-[2.75rem_1fr_2.75rem_1fr]")}>
        <span className={numClass}>{"a" in row ? row.a + 1 : ""}</span>
        <div
          className={cn(
            cellClass,
            "border-r",
            row.kind === "removed" && removedBg,
            row.kind === "added" && hatched,
          )}
        >
          {left}
        </div>
        <span className={numClass}>{"b" in row ? row.b + 1 : ""}</span>
        <div
          className={cn(
            cellClass,
            row.kind === "added" && addedBg,
            row.kind === "removed" && hatched,
          )}
        >
          {right}
        </div>
      </div>
    );
  }

  return (
    <div {...data} className={cn(rowClass, "grid-cols-[3.5rem_1fr]")}>
      <span className={numClass}>{row.kind === "removed" ? row.a + 1 : row.b + 1}</span>
      <div
        className={cn(
          cellClass,
          row.kind === "removed" &&
            cn(removedBg, "text-red-900 line-through decoration-red-900/40 dark:text-red-200"),
          row.kind === "added" && cn(addedBg, "text-green-900 dark:text-green-200"),
        )}
      >
        {row.kind === "changed" ? (
          <Inline groups={row.groups} side="both" />
        ) : row.kind === "removed" ? (
          text("a", row.a)
        ) : (
          text("b", row.b)
        )}
      </div>
    </div>
  );
}
