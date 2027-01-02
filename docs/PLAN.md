# Piano di sviluppo

Stato: `[ ]` da fare · `[~]` in corso · `[x]` fatto

## Milestone 0 — Scaffolding e infrastruttura

- [x] Creare app Next.js (App Router, TypeScript, ESLint, Tailwind, `src/`), gestore pacchetti pnpm
- [x] Prettier + regole ESLint, script `lint`, `typecheck`, `format`
- [x] Installare shadcn/ui e componenti base (button, input, dialog, dropdown, popover, calendar)
- [x] Prisma + schema iniziale da `docs/ARCHITECTURE.md`, prima migrazione, `seed.ts` con una board d'esempio
- [x] `.env.example` completo
- [x] Vitest per unit test, Playwright per un test e2e smoke
- [x] GitHub Actions: lint + typecheck + test su ogni PR

## Milestone 1 — Autenticazione mono-utente

- [x] Auth.js con provider GitHub e Google, accesso consentito solo a `ALLOWED_EMAIL`
- [x] Proxy (ex middleware) che protegge tutte le rotte tranne `/login`
- [x] Pagina di login minimale

## Milestone 2 — Board, liste, card (nucleo)

- [x] Pagina `/boards`: elenco, crea, rinomina, colore, archivia
- [x] Vista board: liste orizzontali scrollabili, crea/rinomina/archivia lista
- [x] Card: crea rapida in fondo alla lista, rinomina inline, archivia
- [x] Drag & drop con dnd-kit: card nella lista, card tra liste, riordino liste
- [x] Posizioni con fractional indexing, aggiornamenti ottimistici con rollback
- [x] Scorciatoie da tastiera di base (`n` nuova card, `Esc` chiudi)

## Milestone 3 — Dettaglio card

- [x] Modale dettaglio aperta via URL (`/boards/[id]?card=[cardId]`)
- [x] Descrizione in markdown (editor + anteprima)
- [x] Date di inizio e scadenza, flag completato, badge sulla card (scaduta / in scadenza)
- [x] Etichette per board: crea, modifica colore/nome, assegna alle card
- [x] Checklist multiple con item, progresso mostrato sulla card
- [x] Sposta/copia card in altra lista o board

## Milestone 4 — Ricerca e filtri

- [x] Barra di ricerca globale (`/` per focus) su titolo e descrizione
- [x] Filtri nella vista board: etichette, scadenza, completate
- [x] Filtri persistiti nell'URL

## Milestone 5 — Vista calendario

- [x] Pagina `/calendar` con vista mese e settimana, card con scadenza
- [x] Filtro per board ed etichetta
- [x] Drag di una card su un altro giorno per cambiarne la scadenza
- [x] Click su una card apre il dettaglio

## Milestone 6 — Rifinitura e deploy

- [x] Responsive e uso da mobile
- [x] Tema chiaro/scuro
- [x] Archivio consultabile e ripristino
- [x] Deploy su Vercel + database Supabase, migrazioni in produzione
- [x] Backup: export JSON di tutte le board

## Milestone 7 — Server MCP per Claude

- [x] Endpoint MCP remoto `/api/mcp` (Streamable HTTP) con tool di lettura e scrittura
- [x] Authorization server OAuth 2.1: metadata, registrazione dinamica, client ID metadata document, PKCE, refresh token a rotazione, revoca
- [x] Pagina di consenso dietro login GitHub, solo `ALLOWED_EMAIL`
- [x] Pagina `/connections` con URL del connettore e revoca dei client
- [x] Test unitari ed e2e del flusso OAuth + tool

## Miglioramenti

- [x] Contatore delle card nell'intestazione di ogni lista (`visibili/totali` con i filtri attivi)
- [x] Board alta quanto la finestra: le liste scorrono al loro interno e la barra di scorrimento orizzontale resta sempre visibile

## Milestone 8 — Pianificazione e produttività

- [x] Priorità delle card da P0 (massima) a P4, opzionale; badge, filtro della board, tool MCP
- [x] Super board `/priority`: card P0 e P1 di tutte le board, colonne per lista di origine (unite per nome), righe per priorità (P0 = expedite lane), drag per cambiare priorità o lista
- [x] Vista `/today`: scadute, oggi, prossimi 7 giorni, completamento con un click
- [x] Card ricorrenti: giornaliera, giorni lavorativi, settimanale, mensile, annuale, ogni N; al completamento si crea la prossima occorrenza
- [x] Feed iCal privato delle scadenze (Integrazioni → Calendario), URL rigenerabile e disattivabile
- [x] Allegati e immagini nelle card (Vercel Blob privato, anteprime, copertina sulla card)
- [x] Storico attività (tu o Claude) con undo: pagina `/activity`, sezione nel dettaglio card, Ctrl/Cmd+Z sulla board, tool MCP
- [x] Template di board (liste, etichette, opzionalmente card) e di card (descrizione, priorità, etichette, checklist); pagina `/templates`, tool MCP
- [x] Dashboard statistiche `/stats`: indicatori, completate per settimana, scadute per board, tempo medio nella lista; tool MCP `get_stats`
- [x] Restyling "pulito e moderno": nuovi token di colore e ombre, logo, navigazione con pagina attiva, board e card più leggibili, dettaglio card con breadcrumb, intestazioni comuni nelle pagine secondarie, griglia board con conteggi, login
- [x] Calendario KDP `/kdp`: settimane come righe, due lane (account principale e secondario), attività con note e stato fatto, drag tra settimane e account, tool MCP
- [x] Icona dell'app RDL Self Publishing: favicon, icona per la home del telefono, manifest, logo nell'header e nel login
- [x] Libri KDP `/kdp/libri`: import dal Bookshelf (bookmarklet, entrambi gli account) di titoli, collane, formati, stato, ASIN e prezzo; abbinamento automatico alle card per titolo e mercato, abbinamenti incerti da confermare; libri collegati nel dettaglio card; tool MCP
- [x] Archiviazione in blocco dal menu lista: tutte le card o solo le completate, annullabile; menu della card visibile anche su touch
- [x] Calendario KDP: ogni account diviso in Pianificato e Reale, drag fra le quattro corsie, scorrimento orizzontale su telefono, tool MCP con `track`
- [x] Vendite KDP `/kdp/vendite`: import dello storico dai Report di KDP (bookmarklet, per giorno, titolo e mercato: copie per formato, pagine KENP, royalty in EUR), dashboard con filtri nell'URL, indicatori con confronto sul periodo precedente, andamento, cumulato, mix formati (torte «Top 5 titoli» e «Per formato» per misura, clic per filtrare il libro), mercati, collane, tabella libri con tendenza, giorno della settimana, calendario, curve di lancio; tool MCP `get_kdp_sales`
- [x] Automazioni dall'import del Bookshelf: un formato che va online crea l'attività nella colonna Reale della settimana e completa la card collegata spostandola nella lista "Done"; un formato bloccato porta la card a P0 (tutto annullabile)
- [x] Secondo account KDP: account riconosciuto all'import (Bookshelf e Report), nessun account predefinito, import rifiutato se i dati sono dell'altro account
- [x] Import KDP senza attrito: preferito unico «RDL KDP» per Bookshelf e Report, titoli senza libro segnalati e assegnabili a mano (alias), promemoria in Oggi e badge quando i dati KDP sono vecchi
- [x] Riepilogo settimanale `/riepilogo`, incassi attesi `/kdp/incassi`, export Excel annuale per il commercialista, obiettivo mensile di royalty per account con proiezione; tool MCP `get_weekly_review`, `get_kdp_payouts`, `set_kdp_goal`
- [x] KDP integrato: attività della settimana in Oggi, chip settimanale nel calendario, ricerca estesa a libri, ASIN e attività KDP
- [x] Spesa Amazon Ads: import del report «Prodotto pubblicizzato» (CSV o Excel), tassi di cambio, margine netto, ACoS e spesa per libro nella dashboard Vendite e nel tool MCP
- [x] Collane: volume letto dal titolo o impostato a mano, read-through fra i volumi in Vendite; storico dei prezzi di listino dagli import del Bookshelf con l'effetto sulle vendite
- [x] Collane: voce di menu per le serie pubblicate e in lavorazione (account e pen name per collana, libri pianificati collegabili al libro KDP, a card e attività, data di pubblicazione a mano o ricavata), 6 tool MCP
- [x] Robotti&Robotte: calendario editoriale del canale (specifica in `docs/specifiche-calendario-contenuti.md`) con schede, layer per piattaforma, metriche, voti, piano settimanale A/B/C/D, pannello «Da fare» e 13 tool MCP
- [x] Social: una voce di menu con selettore dei canali (Robotti & Robotte, Rosario Di Leva scrittore, Ufficio Relazioni, Squadra Corta IT ed EN), stesse funzioni per ogni canale, redirect dalle vecchie URL, promemoria Telegram escludibile per canale, `progetto` MCP su tutti i canali
- [x] Social, Ufficio Relazioni completo: TikTok, YouTube Short e Instagram Reel alle 18:00, rubrica «Posta della Macchinetta», piano lun-ven dall'11/01/2027 (contenuti ripresi dalla PR #68)
- [x] Confronto versioni `/confronta`: due versioni di un documento (.docx, .txt, .md) dal computer o dagli allegati di una card (pulsante "Confronta versioni" con almeno due documenti allegati), vista affiancata o unica con parole tolte e aggiunte evidenziate, solo modifiche, opzioni per ignorare spazi, maiuscole e tipografia, navigazione fra le modifiche; tool MCP `compare_attachments`
- [x] Vendite KDP: periodo «Oggi» (fuso Europe/Rome, confronto con ieri, avviso sui report in ritardo) e filtro «Solo resi» (`neg=1`) con elenco dei movimenti negativi; `get_kdp_sales` con `negativeOnly`
- [x] KDP «Da pubblicare» `/kdp/da-pubblicare`: libri trovati nelle cartelle di lavoro (pronti, in lavorazione, idee, fermati) che non risultano online su nessuno dei quattro account; correzioni a mano, 3 tool MCP per la scansione

## Dopo l'MVP (idee)

- Allegati (Vercel Blob / Supabase Storage)
- Card ricorrenti
- Import da Trello (JSON export)
- PWA e notifiche di scadenza
- Template di board
