"use client";

import {
  CheckIcon,
  CopyIcon,
  EyeOffIcon,
  FolderClockIcon,
  MoreHorizontalIcon,
  RotateCcwIcon,
  SearchIcon,
  XIcon,
} from "lucide-react";
import Link from "next/link";
import { startTransition, useOptimistic, useState } from "react";
import { toast } from "sonner";

import { LocalDateTime } from "@/components/local-date-time";
import { PageHeader } from "@/components/page-header";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { accountLabel, KDP_ACCOUNTS, type KdpAccount } from "@/lib/kdp";
import { STATUS_LABELS } from "@/lib/kdp-books";
import type { KdpFreshness } from "@/lib/kdp-freshness";
import {
  FOLDER_STAGES,
  type FolderBookRow,
  type FolderBookState,
  type FolderOverride,
  type FolderStage,
  withOverride,
} from "@/lib/kdp-unpublished";
import type { ActionResult } from "@/server/actions/result";
import { setFolderBookOverride } from "@/server/actions/kdp-unpublished";

import { KdpTabs } from "./kdp-tabs";

type State = FolderBookState["state"];

const STATES: { value: State; label: string }[] = [
  { value: "unpublished", label: "Da pubblicare" },
  { value: "published", label: "Già pubblicati" },
  { value: "hidden", label: "Nascosti" },
];

const dateFormat = new Intl.DateTimeFormat("it-IT", { dateStyle: "medium", timeZone: "UTC" });

export function KdpUnpublishedView({
  books,
  freshness,
}: {
  books: FolderBookRow[];
  freshness: KdpFreshness;
}) {
  const [rows, applyOverride] = useOptimistic(
    books,
    (current, change: { id: string; override: FolderOverride | null }) =>
      current.map((row) => (row.id === change.id ? withOverride(row, change.override) : row)),
  );
  const [query, setQuery] = useState("");
  const [state, setState] = useState<State>("unpublished");
  const [account, setAccount] = useState<KdpAccount | "all" | "none">("all");
  const [stage, setStage] = useState<FolderStage | "all">("all");

  const needle = query.trim().toLowerCase();
  const visible = rows.filter(
    (row) =>
      row.state === state &&
      (stage === "all" || row.stage === stage) &&
      (account === "all" || (row.account ?? "none") === account) &&
      (!needle ||
        [row.title, row.penName, row.path, row.market, row.notes].some((v) =>
          v?.toLowerCase().includes(needle),
        )),
  );
  const count = (value: State) => rows.filter((row) => row.state === value).length;
  const scannedAt = books.reduce<string | null>(
    (last, { scannedAt: at }) => (last === null || at > last ? at : last),
    null,
  );

  // On failure the optimistic state rolls back by itself when the transition ends.
  function change(row: FolderBookRow, override: FolderOverride | null) {
    startTransition(async () => {
      applyOverride({ id: row.id, override });
      const result = await setFolderBookOverride({ id: row.id, override }).catch(
        (): ActionResult => ({ ok: false, error: "Connessione non riuscita. Riprova." }),
      );
      if (!result.ok) toast.error(result.error);
    });
  }

  return (
    <main className="mx-auto flex w-full max-w-5xl flex-col gap-5 p-4 sm:p-6">
      <PageHeader
        icon={FolderClockIcon}
        title="Libri da pubblicare"
        description="I libri delle cartelle di lavoro, finiti o solo ideati, che non risultano online su nessuno dei quattro account KDP."
      />
      <KdpTabs current="unpublished" />

      {books.length === 0 ? (
        <p className="rounded-xl border border-dashed p-8 text-center text-sm text-muted-foreground">
          Nessuna scansione ancora. Chiedi a Claude, sul computer con le cartelle dei libri, di
          aggiornare i libri da pubblicare.
        </p>
      ) : (
        <>
          <div className="text-sm text-muted-foreground">
            <p>
              Cartelle lette {scannedAt && <LocalDateTime value={new Date(scannedAt)} />}. Il
              confronto usa l&apos;ultimo import del{" "}
              <Link href="/kdp/libri" className="underline underline-offset-2">
                Bookshelf
              </Link>
              : un libro uscito dopo compare ancora qui.
            </p>
            <p>
              {KDP_ACCOUNTS.map(({ value, label }) => {
                const last = freshness[value].books;
                return (
                  <span key={value} className="mr-4 inline-block">
                    {label}: {last ? <LocalDateTime value={new Date(last)} /> : "mai importato"}
                  </span>
                );
              })}
            </p>
          </div>

          <div role="group" aria-label="Stato" className="flex flex-wrap gap-2">
            {STATES.map(({ value, label }) => (
              <Button
                key={value}
                size="sm"
                variant={state === value ? "default" : "outline"}
                aria-pressed={state === value}
                onClick={() => setState(value)}
              >
                {label} ({count(value)})
              </Button>
            ))}
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <div className="relative min-w-56 flex-1">
              <SearchIcon className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" />
              <Input
                type="search"
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder="Cerca per titolo, pen name, mercato o cartella"
                aria-label="Cerca libri da pubblicare"
                className="pl-8"
              />
            </div>
            <Select value={stage} onValueChange={(v) => setStage(v as FolderStage | "all")}>
              <SelectTrigger className="w-44" aria-label="Avanzamento">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">Ogni avanzamento</SelectItem>
                {FOLDER_STAGES.map(({ value, label }) => (
                  <SelectItem key={value} value={value}>
                    {label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <Select
              value={account}
              onValueChange={(v) => setAccount(v as KdpAccount | "all" | "none")}
            >
              <SelectTrigger className="w-44" aria-label="Account previsto">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">Tutti gli account</SelectItem>
                {KDP_ACCOUNTS.map(({ value, label }) => (
                  <SelectItem key={value} value={value}>
                    {label}
                  </SelectItem>
                ))}
                <SelectItem value="none">Da decidere</SelectItem>
              </SelectContent>
            </Select>
          </div>

          {visible.length === 0 && (
            <p className="rounded-xl border border-dashed p-6 text-center text-sm text-muted-foreground">
              Nessun libro con questi filtri.
            </p>
          )}
          {FOLDER_STAGES.map(({ value, label, hint }) => {
            const group = visible.filter((row) => row.stage === value);
            if (group.length === 0) return null;
            return (
              <section key={value} aria-labelledby={`stage-${value}`}>
                <h2 id={`stage-${value}`} className="font-semibold">
                  {label} ({group.length})
                </h2>
                <p className="mb-2 text-sm text-muted-foreground">{hint}</p>
                <ul className="divide-y rounded-xl border bg-card shadow-card">
                  {group.map((row) => (
                    <FolderBookItem key={row.id} row={row} onChange={(o) => change(row, o)} />
                  ))}
                </ul>
              </section>
            );
          })}
        </>
      )}
    </main>
  );
}

function FolderBookItem({
  row,
  onChange,
}: {
  row: FolderBookRow;
  onChange: (override: FolderOverride | null) => void;
}) {
  async function copyPath() {
    try {
      await navigator.clipboard.writeText(row.path);
      toast.success("Percorso copiato");
    } catch {
      toast.error("Copia non riuscita.");
    }
  }
  const details = [
    row.market,
    row.account ? accountLabel(row.account) : "Account da decidere",
    row.penName,
    row.phase && `Fase: ${row.phase}`,
    row.plannedDate &&
      `Uscita prevista: ${dateFormat.format(new Date(`${row.plannedDate}T00:00:00Z`))}`,
  ].filter(Boolean);
  return (
    <li className="flex items-start gap-2 p-3" data-testid="folder-book">
      <div className="min-w-0 flex-1">
        <h3 className="font-medium">{row.title}</h3>
        <p className="text-sm text-muted-foreground">{details.join(" · ")}</p>
        {row.notes && <p className="mt-1 text-sm">{row.notes}</p>}
        {row.shelf && (
          <p className="mt-1 text-sm text-amber-700 dark:text-amber-300">
            Su KDP ({accountLabel(row.shelf.account)}, {STATUS_LABELS[row.shelf.status]}
            {row.shelf.missing ? ", assente dall'ultimo import" : ""}): {row.shelf.title}
          </p>
        )}
        <p className="mt-1 text-xs break-all text-muted-foreground">{row.path}</p>
      </div>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant="ghost" size="icon" aria-label={`Azioni per ${row.title}`}>
            <MoreHorizontalIcon />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuItem onSelect={copyPath}>
            <CopyIcon />
            Copia percorso
          </DropdownMenuItem>
          {row.state !== "published" && (
            <DropdownMenuItem onSelect={() => onChange("published")}>
              <CheckIcon />
              Segna come pubblicato
            </DropdownMenuItem>
          )}
          {row.state === "published" && (
            <DropdownMenuItem onSelect={() => onChange("unpublished")}>
              <XIcon />
              Non è pubblicato
            </DropdownMenuItem>
          )}
          {row.state !== "hidden" && (
            <DropdownMenuItem onSelect={() => onChange("hidden")}>
              <EyeOffIcon />
              Nascondi
            </DropdownMenuItem>
          )}
          {row.override && (
            <DropdownMenuItem onSelect={() => onChange(null)}>
              <RotateCcwIcon />
              Torna allo stato automatico
            </DropdownMenuItem>
          )}
        </DropdownMenuContent>
      </DropdownMenu>
    </li>
  );
}
