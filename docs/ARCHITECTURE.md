# Architettura

## Principi

- **Mono-utente**: un solo account autorizzato (email in `ALLOWED_EMAIL`). Niente workspace, ruoli o condivisione.
- **Server-first**: Server Components per la lettura, Server Actions per le mutazioni. Niente API REST separata finché non serve.
- **UI ottimistica**: il drag & drop aggiorna subito lo stato locale, poi persiste; in caso di errore si fa rollback.
- **Semplice da deployare**: Vercel + Postgres gestito, nessun altro servizio.

## Autenticazione

- Auth.js v5 (`src/auth.ts`) con provider GitHub e Google, attivati solo se le rispettive credenziali sono nel `.env`.
- Sessione JWT in cookie cifrato, nessun adapter e nessuna tabella utenti: l'app è mono-utente.
- Il callback `signIn` accetta solo gli indirizzi in `ALLOWED_EMAIL` (uno o più, separati da virgola); per Google l'email deve essere verificata.
- La sessione è ricontrollata contro `ALLOWED_EMAIL` a ogni lettura (callback `jwt`): togliere un indirizzo chiude subito le sue sessioni.
- `src/proxy.ts` (il middleware di Next 16) reindirizza a `/login` chi non è autenticato. È un controllo ottimistico: Server Components e Server Actions chiamano comunque `requireSession()` da `src/server/session.ts`.

## Modello dati (Prisma)

Schema definitivo in `prisma/schema.prisma`; quello sotto è il riferimento logico.

```prisma
model Board {
  id         String   @id @default(cuid())
  title      String
  color      String?
  position   String          // fractional index
  archived   Boolean  @default(false)
  lists      List[]
  labels     Label[]
  createdAt  DateTime @default(now())
  updatedAt  DateTime @updatedAt
}

model List {
  id        String   @id @default(cuid())
  boardId   String
  board     Board    @relation(fields: [boardId], references: [id], onDelete: Cascade)
  title     String
  position  String          // fractional index
  archived  Boolean  @default(false)
  cards     Card[]
  @@index([boardId, position])
}

model Card {
  id          String      @id @default(cuid())
  listId      String
  list        List        @relation(fields: [listId], references: [id], onDelete: Cascade)
  title       String
  description String?     // markdown
  position    String      // fractional index
  startDate   DateTime?
  dueDate     DateTime?
  completed   Boolean     @default(false)
  archived    Boolean     @default(false)
  labels      CardLabel[]
  checklists  Checklist[]
  createdAt   DateTime    @default(now())
  updatedAt   DateTime    @updatedAt
  @@index([listId, position])
  @@index([dueDate])
}

model Label {
  id      String      @id @default(cuid())
  boardId String
  board   Board       @relation(fields: [boardId], references: [id], onDelete: Cascade)
  name    String
  color   String
  cards   CardLabel[]
}

model CardLabel {
  cardId  String
  labelId String
  card    Card  @relation(fields: [cardId], references: [id], onDelete: Cascade)
  label   Label @relation(fields: [labelId], references: [id], onDelete: Cascade)
  @@id([cardId, labelId])
}

model Checklist {
  id       String          @id @default(cuid())
  cardId   String
  card     Card            @relation(fields: [cardId], references: [id], onDelete: Cascade)
  title    String
  position String
  items    ChecklistItem[]
}

model ChecklistItem {
  id          String    @id @default(cuid())
  checklistId String
  checklist   Checklist @relation(fields: [checklistId], references: [id], onDelete: Cascade)
  text        String
  done        Boolean   @default(false)
  position    String
}
```

### Ordinamento

Le posizioni usano **fractional indexing** (libreria `fractional-indexing`): spostare una card aggiorna una sola riga, senza rinumerare la lista.

Le chiavi vanno confrontate byte per byte: le colonne `position` hanno collation `"C"` (migrazione `position_c_collation`), perché con `en_US.UTF-8`, il default di Supabase, `"a0"` finirebbe prima di `"Zz"`. Nel codice il confronto usa `<` sulle stringhe, che è coerente.

Le Server Actions di spostamento ricevono gli id dei vicini (`beforeId`, `afterId`) e calcolano la posizione dal database.

### Aggiornamenti ottimistici

Nella vista board lo stato client (`BoardView`) è la fonte di verità finché la pagina è aperta: le azioni su liste e card non rivalidano la pagina. Ogni mutazione applica subito una trasformazione funzionale dello stato e, se la Server Action fallisce, applica la trasformazione inversa (ripristino di titolo, posizione o elemento) e mostra un toast. Le trasformazioni sono funzionali, non snapshot, così due mutazioni concorrenti non si sovrascrivono. Gli elementi appena creati hanno id `temp-…` e non sono trascinabili finché il server non restituisce l'id reale.

## Struttura cartelle (prevista)

```
src/
  app/
    (auth)/login/          pagina di login
    api/auth/[...nextauth]/ route handler di Auth.js
    boards/                elenco board
    boards/[boardId]/      vista board (kanban)
    calendar/              vista calendario
    search/                ricerca globale
  components/
    board/                 Board, List, Card, DnD
    card-detail/           modale dettaglio card
    ui/                    shadcn/ui
  auth.ts                  configurazione Auth.js
  proxy.ts                 protezione rotte (ex middleware)
  server/
    session.ts             requireSession()
    actions/               Server Actions (board, list, card, label, checklist)
    db.ts                  client Prisma (adapter pg)
  lib/                     utilità (validazione zod, date, posizioni)
  generated/prisma/        client Prisma generato (non versionato)
prisma/
  schema.prisma
  migrations/
  seed.ts
prisma.config.ts           config Prisma 7 (schema, migrazioni, seed)
e2e/                       test Playwright
```

## Dettaglio card

- La modale (`CardDetailDialog`) si apre con `?card=<id>` nell'URL, aggiornato con `history.pushState` senza ricaricare la pagina: il link è condivisibile e il tasto indietro la chiude.
- I dati del dettaglio arrivano dalla Server Action `getCardDetail`, chiamata dal client all'apertura. La modale ha uno stato proprio con aggiornamenti ottimistici e notifica la board (o il calendario) con callback (`onCardChange`, `onCardPlaced`, `onCardRemoved`, `onLabelsChange`), così il riepilogo sulla card resta allineato anche dopo un rollback.
- Le etichette appartengono alla board: spostando una card in un'altra board le sue etichette vengono rimosse; copiandola si mantengono solo nella stessa board.
- La descrizione è Markdown (GFM) renderizzato con `react-markdown`, senza HTML grezzo, quindi senza rischio XSS.
- Le operazioni su una checklist appena creata (ancora con id `temp-…`) vengono accodate finché il server non restituisce l'id reale.
- Le date sono salvate in UTC e mostrate nel fuso del browser. Il badge di scadenza viene renderizzato solo lato client per evitare differenze di idratazione; "in scadenza" significa entro 24 ore.
- Nei campi di testo dentro la modale, Esc annulla l'editing senza chiudere la modale; un secondo Esc la chiude.

## Archivio e backup

- Board, liste e card si archiviano (flag `archived`) e si consultano in `/archive`, raggiungibile dal menu utente. Ripristinare una lista o una card ripristina anche i contenitori archiviati. L'eliminazione definitiva è possibile solo per elementi già archiviati e chiede conferma.
- `GET /api/export` (menu utente → "Esporta backup") scarica un JSON con tutte le board, archiviate comprese: liste, card, etichette, checklist. Richiede la sessione.

## Tema, mobile e accessibilità

- Tema chiaro, scuro o di sistema con `next-themes` (classe `dark` su `<html>`); le superfici di liste e card usano i token `--list` e `--list-card`.
- Design "pulito e moderno": neutri caldi in OKLCH, accento indaco (`--primary`/`--brand`, `#4f46e5` chiaro, `#818cf8` scuro), raggio base 0,75rem, ombre delle card nei token `--elevation-card*` (utility `shadow-card`, `shadow-card-hover`), altezza dell'header in `--header-height`. Logo e nome in `src/components/brand.tsx`, navigazione principale con link attivo in `src/components/app-nav.tsx`, intestazioni delle pagine secondarie con `PageHeader`.
- Badge di priorità e scadenza tinti (sfondo chiaro + testo scuro, in scuro sfondo al 15% + testo chiaro); pieni solo P0 e le scadenze superate, per farli risaltare. Lo sfondo della board è un gradiente che scurisce soltanto il colore scelto, così il titolo bianco mantiene il contrasto.
- `DndContext` ha un `id` fisso, altrimenti gli id generati da dnd-kit differiscono fra server e client (errore di hydration).
- Su touch il drag parte con una pressione prolungata (250 ms), così lo scorrimento resta libero; la board scorre in orizzontale dentro il proprio contenitore.
- Colori di board ed etichette con contrasto WCAG AA: il testo delle etichette è bianco o scuro in base allo sfondo (`labelTextColor`), verificato da test unitari.
- Niente controlli annidati: card e header delle liste ricevono i listener di mouse e touch, mentre il drag da tastiera parte dal bottone del titolo (Spazio sposta, Invio apre o rinomina).
- Gli e2e eseguono axe-core (WCAG 2 A/AA) sulle pagine principali, in tema chiaro e scuro, e falliscono su violazioni serie o critiche.

## Test

- Vitest per la logica pura (`src/lib`).
- Playwright per i flussi end-to-end. I test autenticati (`e2e/fixtures.ts`) creano un cookie di sessione Auth.js valido firmato con `AUTH_SECRET`, senza codice di test nell'app. Coprono login e redirect, board, liste e card con drag & drop, dettaglio card, ricerca e filtri, calendario, archivio, export, tema, layout mobile e accessibilità.
- La CI usa Postgres 16 con collation `en_US.utf8`, come Supabase.

## Deploy

- Vercel (progetto `rdlproductivity`, regione funzioni `fra1`) collegato al repo.
- Database Supabase (progetto `RDLproductivity`, `eu-central-1`), con un utente `prisma` dedicato. `DATABASE_URL` punta al transaction pooler (porta 6543) per il runtime serverless; `DATABASE_URL_UNPOOLED` punta al session pooler (porta 5432) per `prisma migrate deploy`, eseguito dal build solo in produzione.
- Le tabelle non sono esposte dalla Data API di Supabase: nessun permesso per i ruoli `anon` e `authenticated`. In più, RLS attiva su ogni tabella: una tabella nuova va creata con `ENABLE ROW LEVEL SECURITY`.
- Header di sicurezza per tutte le pagine in `next.config.ts` (niente iframe, `nosniff`, `Referrer-Policy`, `Permissions-Policy`).

## Ricerca

- Barra di ricerca nell'header (`/` per il focus) che porta a `/search?q=`.
- `ILIKE` (Prisma `contains`, `mode: "insensitive"`) su titolo e descrizione delle card non archiviate di board e liste non archiviate, massimo 50 risultati, più le board il cui titolo corrisponde. I risultati evidenziano le occorrenze e aprono la card nella sua board (`?card=`).
- Full-text Postgres (`tsvector`) solo se le prestazioni lo richiederanno.

## Filtri della board

- Etichette (OR, con l'opzione "Senza etichette"), scadenza (scadute, oggi, entro 7 giorni, senza scadenza) e stato (completate, da completare); le categorie si combinano in AND.
- Lo stato è nell'URL (`?labels=…&due=…&status=…`), aggiornato con `history.replaceState`: sopravvive al reload e si può condividere.
- Il filtro è solo lato client sulle card già caricate. I filtri di scadenza dipendono da orologio e fuso del browser, quindi si applicano dopo l'idratazione.
- Con un filtro attivo il drag & drop è disattivato: le posizioni si calcolano dai vicini visibili, e con card nascoste sarebbero sbagliate.

## Calendario

- `/calendar?view=month|week&date=YYYY-MM-DD&board=…&label=…`: viste mese e settimana (lunedì come primo giorno) delle card con scadenza.
- Il server non conosce il fuso del browser: carica le card in un intervallo UTC allargato di due giorni per lato rispetto alle settimane visibili (`serverRange`), mentre la griglia e il raggruppamento per giorno vengono calcolati nel browser dopo l'idratazione.
- Trascinando una card su un altro giorno cambia la data e resta invariata l'ora locale (`moveToDay`), con aggiornamento ottimistico e rollback. Il server rifiuta lo spostamento se la scadenza finisce prima della data di inizio.
- Il click su una card apre la stessa `CardDetailDialog` della board (`?card=`), sincronizzata con il calendario tramite le stesse callback.

## Server MCP (Claude)

Claude (claude.ai, app desktop e mobile) si collega come connettore personalizzato all'URL `https://<dominio>/api/mcp`.

- **Endpoint**: `src/app/api/mcp/route.ts` con `mcp-handler` 2.x e SDK MCP v2 (Streamable HTTP stateless, protocollo 2026-07-28 e fallback 2025). Tool in `src/server/mcp/tools.ts`.
- **Riuso delle Server Actions**: ogni tool gira dentro `runAsMcpUser()` (`src/server/mcp-context.ts`, `AsyncLocalStorage`); `requireSession()` e `isAuthenticated()` accettano quel contesto, quindi validazione zod, fractional indexing e regole restano in un solo posto.
- **Authorization server** (stesso dominio, issuer = origine pubblica):
  - `/.well-known/oauth-protected-resource[/api/mcp]` (RFC 9728) e `/.well-known/oauth-authorization-server` (RFC 8414);
  - `/oauth/register` (registrazione dinamica RFC 7591) e client ID metadata document (`client_id` = URL https, scaricato e validato);
  - `/oauth/authorize`: pagina di consenso dietro il login Auth.js (GitHub), quindi solo `ALLOWED_EMAIL`; protetta da framing; la Server Action rivalida tutta la richiesta;
  - `/oauth/token`: `authorization_code` con PKCE S256 obbligatorio, `refresh_token` con rotazione; `/oauth/revoke` (RFC 7009).
- **Token**: opachi (256 bit), salvati solo come hash SHA-256 (`OAuthCode`, `OAuthToken`, `OAuthClient`, RLS attiva). Access token 1 h, refresh 60 giorni, codici 5 min monouso. Ogni token è legato alla risorsa `/api/mcp` (RFC 8707) e all'email, ricontrollata contro `ALLOWED_EMAIL` a ogni richiesta.
- **Client per URL**: il documento si scarica solo da host pubblici (niente IP, nomi interni o porte diverse), al massimo 64 KB; `/oauth/token` e `/oauth/revoke`, che sono pubblici, lo scaricano solo per i client già autorizzati (`isClientWithoutGrants`).
- **Revoca**: pagina `/connections` (menu utente → Integrazioni).

## Priorità, super board e vista Oggi

- `Card.priority`: intero 0-4 nullable (0 = massima), vincolo `CHECK` nel database. Costanti ed etichette in `src/lib/priority.ts`; filtro della board via parametro `priority=0,1,none`.
- Le viste trasversali (`/priority`, `/today`) leggono card "aggregate" (`AggregateCard`: riepilogo + board, lista ed etichette risolte) da `src/server/queries/aggregate.ts` e riusano il dialog della card tramite il parametro `?card=`.
- Super board: colonne = nomi di lista normalizzati (trim, minuscole) delle board che hanno card P0/P1, ordinate per posizione della lista nella sua board; righe = P0 (expedite lane) e P1. Il drag cambia priorità e/o sposta la card nella lista omonima della sua board, in un'unica Server Action (`moveCardToList` con `priority`).
- Vista Oggi: il server restituisce un intervallo largo (il fuso del browser non è noto); le sezioni si calcolano nel client dopo l'idratazione (`src/lib/agenda.ts`).

## Card ricorrenti

- `Card.recurrence` (JSONB): `{ rule, interval, timeZone }`, validato con zod (`src/lib/recurrence.ts`). Richiede una scadenza; togliendo la scadenza la regola viene rimossa.
- Completare una card ricorrente (dialog, vista Oggi o MCP) crea nella stessa transazione la prossima occorrenza subito dopo di essa nella lista: stessi titolo, descrizione, priorità, etichette e checklist (con elementi non spuntati), scadenza successiva e inizio traslato dello stesso intervallo. La regola passa alla nuova card, quella completata non si ripete più.
- La data successiva mantiene l'ora locale nel fuso salvato nella regola (cambio dell'ora legale compreso) e salta le occorrenze già passate.

## Feed iCal

- `GET /api/calendar/<token>.ics` (fuori dal proxy di Auth.js): le app di calendario non fanno login, quindi l'URL è la credenziale.
- Il token è `HMAC-SHA256(AUTH_SECRET, "ical-feed:<versione>")`: nel database c'è solo la versione (`AppSetting` `ical.version`, positiva = attivo, negativa = disattivato). "Rigenera" incrementa la versione e invalida l'URL precedente; il confronto è a tempo costante.
- Eventi: card attive con scadenza dagli ultimi 90 giorni in poi, 30 minuti dalla scadenza, titolo con `✓` se completata e `[P0]`…`[P4]`, link alla card. Writer RFC 5545 in `src/lib/ical.ts` (escape e folding a 75 ottetti).

## Storico attività e undo

- Ogni Server Action che modifica dati chiama `logActivity()` (`src/server/activity.ts`): tipo, riepilogo in italiano, board/card, `entityIds` toccati e le operazioni inverse (`UndoOp[]`, JSON). L'attore è `claude` quando la chiamata arriva dal server MCP (contesto `runAsMcpUser`), altrimenti `user`.
- Operazioni inverse: ripristino di campi (`update`), eliminazione di ciò che è stato creato (etichette, checklist, elementi) o archiviazione (board, liste, card), riassegnazione di etichette, ricreazione con gli stessi id di etichette/checklist/elementi eliminati. Le eliminazioni definitive dall'archivio non si annullano.
- Un'attività si annulla solo se nessuna attività successiva non annullata tocca gli stessi `entityIds` (evita di sovrascrivere modifiche più recenti); l'annullamento è a sua volta registrato. Retention: 180 giorni.
- UI: pagina `/activity` (menu utente), sezione "Attività" nel dettaglio card, Ctrl/Cmd+Z sulla board annulla l'ultima modifica di quella board. MCP: `list_activity`, `undo_activity`.
- e2e: `settle()` aspetta che non ci siano Server Action in corso (POST contate dal fixture `page`), perché `networkidle` si risolve subito se già raggiunto.

## Template

- Modello `Template` (`kind` = `board` | `card`, `data` JSON validato con zod in `src/lib/templates.ts`). Le etichette sono salvate per nome e colore e, all'uso, associate a quelle della board di destinazione o create se mancano.
- Board: liste attive, etichette e, se richiesto, card attive con descrizione, priorità, etichette e checklist (elementi non spuntati). Card: titolo, descrizione, priorità, etichette, checklist. Date, ripetizioni e completamento non entrano nei template.
- Uso: "Crea una board" con il selettore Template; menu lista "Aggiungi card da template…"; salvataggio dal menu board e dal dettaglio card; gestione in `/templates`. La creazione da template è in una transazione e registra un'attività annullabile.

## Allegati

- Modello `Attachment` (nome, URL, tipo, dimensione) e `Card.coverId` per l'immagine di copertina mostrata sulla card.
- Produzione: store **Vercel Blob privato** (`rdlproductivity-attachments`, fra1, `BLOB_READ_WRITE_TOKEN` gestito da Vercel). Il browser carica direttamente su Blob (niente limite di 4,5 MB delle funzioni, max 25 MB per file): `POST /api/attachments/upload` emette un token client solo per l'utente loggato e solo per la cartella `cards/<cardId>/`; poi la Server Action `registerAttachment` verifica il file con `head()` e lo registra.
- Sviluppo e test (`NEXT_PUBLIC_ATTACHMENT_STORAGE=local`): i file vanno in `.data/attachments` tramite la stessa route; stessa registrazione.
- Lettura: `GET /api/attachments/<id>` dietro login, stream dal Blob privato. Solo le immagini raster sono mostrate inline; tutto il resto (SVG compreso) è scaricato, con `nosniff` e CSP `sandbox`.
- Eliminazione: allegato singolo (con conferma, non annullabile) ed eliminazioni definitive dall'archivio rimuovono anche i file non più referenziati.

## Statistiche

- Campi `Card.completedAt` (impostato al completamento, azzerato alla riapertura) e `Card.listEnteredAt` (alla creazione e a ogni cambio di lista). Per le card già esistenti la migrazione usa `updatedAt` e `createdAt` come approssimazione.
- `/stats` (menu utente): quattro indicatori (aperte, completate negli ultimi 7 giorni, scadute, P0/P1 aperte), colonne delle completate per settimana (lunedì-domenica nel fuso del browser, ultime 12), barre delle scadute per board e del tempo medio nella lista attuale (liste omonime unite). Ogni grafico ha la vista tabella completa; il grafico mostra le prime 10 righe.
- Grafici in SVG/HTML senza librerie: una sola serie, colore `--chart-1` (blu validato ≥ 3:1 su sfondo chiaro e scuro), colonne ≤ 24 px con estremo arrotondato di 4 px, etichette solo su picco e settimana corrente, tooltip su hover e focus.

## Calendario KDP

- Pagina `/kdp`, separata dalle board: attività settimanali (modello `KdpTask`: titolo, note, fatto) in una lane per account: **Rosario** (`main`), **Ilaria** (`secondary`), **NonnoPeppe** (`third`, migrazione `kdp_third_account`) e **Mario** (`fourth`, migrazione `kdp_fourth_account`); i valori salvati sono stabili e vincolati da CHECK nel database, i nomi mostrati stanno in `KDP_ACCOUNTS` (`src/lib/kdp.ts`). Il riconoscimento dell'account negli import (`likelyAccount`, `accountMismatch`) confronta tutti gli account.
- **Slot settimanali KDP** (regola KDP: 2 titoli nuovi a settimana per formato e per account): `KdpTask.formats` (array di `ebook`/`paperback`/`hardcover`, vincolo CHECK, migrazione `kdp_task_formats`) si sceglie nella finestra dell'attività. Nella colonna Reale ogni formato segnato usa uno slot della settimana; `slotUsage` (`src/lib/kdp-slots.ts`) somma le attività, la correzione a mano (`AppSetting` `kdp.slots.adjust`: `account|settimana|formato` → delta, mai sotto zero in totale; vecchia più di un anno si pulisce) e confronta con i limiti (`kdp.slots.limits`: base per tutti più eccezioni per account, default 2). In ogni cella Reale una barra mostra i liberi per formato (ambra a zero, rosso oltre); un clic apre + e − per correggere e il link ai limiti; «Limiti slot» in testa al calendario li cambia. Tool MCP `get_kdp_slots`; `create_kdp_task` e `update_kdp_task` accettano `formats`.
- Ogni account è diviso in due corsie (`KdpTask.track`, vincolo CHECK): **Pianificato** (`planned`, predefinito; le attività create prima della divisione sono qui) e **Reale** (`actual`, ciò che è successo davvero, con sfondo verde). Una cella è (settimana, account, corsia); il drag sposta fra settimane, account e corsie. «Settimana dopo» in una cella Pianificato con attività (`shiftKdpPlannedWeek`, tool MCP `shift_kdp_planned_week`) sposta tutte le sue attività, fatte comprese, alla settimana seguente dopo quelle già presenti, nello stesso ordine; si annulla dallo storico. Su telefono le quattro corsie hanno una larghezza minima e la griglia scorre in orizzontale con la colonna delle settimane fissa.
- Ogni attività appartiene a una settimana, salvata come data della domenica (`week`, tipo `date`, senza fuso): le settimane KDP vanno da domenica a sabato come i report di KDP (migrazione `kdp_week_sunday`: le righe salvate col lunedì sono state spostate alla domenica precedente). La pagina mostra 8 settimane a partire da quella corrente, o da quella del giorno in `?week=AAAA-MM-GG` (`?month=AAAA-MM`, nei link vecchi, apre sulla prima settimana del mese); le frecce spostano di 4 settimane. La settimana corrente è evidenziata secondo `DEFAULT_TIME_ZONE`.
- Ordine dentro la cella con fractional indexing (`position` con collation `"C"`); il drag sposta l'attività in fondo alla cella di arrivo, con aggiornamento ottimistico e rollback.
- Le modifiche passano dallo storico attività e si possono annullare (anche l'eliminazione). Tool MCP: `list_kdp_tasks`, `create_kdp_task`, `update_kdp_task` (anche spostamento), `delete_kdp_task`.

## Libri KDP

- Modelli `KdpBook` (account, id del Bookshelf, titolo, collana, `author` = pen name letto dalla riga «di/by …» del Bookshelf, senza «(Autore)»; un import da un preferito o un'estensione vecchi, che non lo manda, non lo cancella; allo stesso modo una riga senza serie riconosciuta non cancella la collana già salvata (lo scraper non distingue «nessuna serie» da una riga che non sa leggere: un cambio di testo su KDP svuoterebbe tutte le collane dell'account); `formats` JSON validato con zod in `src/lib/kdp-books.ts`: formato, stato normalizzato e testo originale, ASIN, prezzo, mercato) e `KdpBookLink` (libro ↔ card, `status` = `confirmed` | `suggested` | `rejected`, `auto`, `score`). Unicità `(account, kdpId)` e `(bookId, cardId)`, vincoli CHECK su account e stato.
- **Import**: KDP non ha API per il Bookshelf. Il bookmarklet (`src/lib/kdp-bookmarklet.ts`, in Libri KDP → Aggiorna da KDP) gira su kdp.amazon.com con la sessione dell'utente, porta la tabella a 50 righe, legge tutte le pagine (interfaccia inglese o italiana) e apre `/kdp/libri/importa#<base64url JSON>`. Il fragment non arriva al server: la pagina lo legge nel browser, mostra l'anteprima, si sceglie l'account e la Server Action `importKdpBooks` fa l'upsert. I libri dell'account assenti dall'import vengono segnati `missingSince`, non eliminati. La riga della serie si cerca fra le 4 righe sopra e le 3 sotto l'autore (mai il titolo) con `SERIES_LINE` (`src/lib/kdp-books.ts`: «Libro in X», «Book 2 in X», «Libro 2 di 5: X», «Book 2 of 5 in X», «Part of X», «Parte di X», «Serie: X»); `cleanSeries` ne estrae il nome. L'import registra un'attività non annullabile.
- **Mercato** di un formato: dalla valuta (USD → US, GBP → UK…); per l'euro dalla lingua del titolo (`euroMarket`). Serve per l'abbinamento e per il link Amazon `amazon.<dominio>/dp/<ASIN>`.
- **Abbinamento** (`proposeLinks`, puro e testato): del titolo della card si usa la parte prima di " — " senza i tag di mercato tra parentesi (`(US)`, `(EN, UK + US)`); del libro il titolo principale (prima di ": "). Punteggio = max(Dice sui token del titolo principale, 0,85 × copertura dei token della card nel titolo completo), +0,1 se il mercato coincide, ×0,4 se è diverso. Titolo identico, mercato compatibile e unico candidato esatto → collegamento automatico (`auto`); altrimenti fino a 3 suggerimenti con punteggio ≥ 0,5 e distanti al massimo 0,2 dal migliore. Si ricalcola a ogni import e con "Ricalcola abbinamenti": i suggerimenti pendenti vengono sostituiti, le coppie confermate o scartate restano e non vengono più proposte.
- Conferma, collegamento manuale e scollegamento (= scartato) passano da `setKdpBookLink`, con attività annullabile (`UndoOp` `kdpLink`, che ripristina lo stato precedente del collegamento).
- UI: `/kdp/libri` (schede Calendario / Libri e ASIN), sezione "Abbinamenti da confermare", ricerca per titolo, collana o ASIN, filtro account e "Solo senza card"; nel dettaglio card la sezione "Libri KDP" con formati, ASIN copiabili e link Amazon. Tool MCP: `list_kdp_books`, `set_kdp_book_link`, `refresh_kdp_suggestions`.

## Archiviazione in blocco

- Menu lista → "Archivia le card completate" / "Archivia tutte le card": la Server Action `archiveCards` archivia le card indicate (solo se attive e nella lista) e registra una sola attività che le ripristina tutte; il toast offre "Annulla" (come Ctrl/Cmd+Z). Tool MCP `archive_list_cards`.
- Il bottone azioni della card, visibile al passaggio del mouse, su dispositivi touch (`pointer: coarse`) è sempre visibile.

## Vendite KDP

- Modello `KdpSale`: una riga per (account, giorno, marketplace, `titleKey`), dove `titleKey` è la chiave KDP della famiglia di formati (`DIGITAL=…:PRINT=…:HARDCOVER=…:`, ASIN separati nelle colonne). Copie per formato, pagine KENP, royalty totali e per formato/KENP in EUR (stime KDP, valuta preferita EUR).
- **Raccolta**: KDP non ha API pubbliche. Il bookmarklet "Vendite KDP" (`src/lib/kdp-sales-collector.ts`) gira su kdpreports.amazon.com con la sessione dell'utente e usa gli stessi endpoint JSON della UI dei Report: istogrammi per mercato (anni, poi mesi) per trovare le coppie (mese, mercato) attive, poi per ciascuna `orders/view/compare` (ordini elaborati per giorno e titolo), `royalties/chart/tooltip/titles` (royalty per giorno e titolo) e `kenp/view/compare` (pagine per giorno e ASIN eBook, ricondotte al `titleKey`). Tre richieste in parallelo, con nuovi tentativi; un riquadro mostra l'avanzamento. Le righe vanno compresse con gzip nel fragment di `/kdp/vendite/importa#gz.…`.
- **Import**: la pagina decomprime e mostra l'anteprima nel browser; la Server Action `importKdpSales` riceve il fragment ancora compresso (resta piccolo anche con anni di dati), lo decomprime con un tetto di 64 MB, lo valida con zod e sostituisce, nel periodo importato, le righe dell'account per i titoli presenti nel report (KDP rivede le cifre recenti; un report parziale non cancella gli altri titoli). Data e periodo dell'ultimo import in `AppSetting` `kdp.sales.<account>`.
- **Dashboard** `/kdp/vendite` (scheda Vendite): i dati arrivano tutti al client e i filtri (periodo, account, libro, formati, mercati, raggruppamento, misura) si applicano in memoria con funzioni pure di `src/lib/kdp-sales.ts`, testate; lo stato è nell'URL. Il filtro account predefinito è «Rosario, Ilaria e NonnoPeppe» (`core`, `KDP_CORE_ACCOUNTS` in `src/lib/kdp.ts`, senza parametro); «Tutti gli account» è `account=all`. Ogni riga è ricondotta al `KdpBook` che possiede uno dei suoi ASIN (stesso account), altrimenti resta come "Titolo non importato". Le vendite per pen name stanno nella scheda «Pen name» (`/kdp/pen-name`): stessi filtri di Vendite nell'URL più `pen`; senza `pen` il confronto (indicatori, tabella ordinabile con libri venduti/totali, copie, KENP, royalty, quota, variazione sul periodo precedente, media per libro venduto, Ads e netto; andamento impilato `penNameSeries` con al più 6 gruppi, quota delle royalty), con `pen` il dettaglio (indicatori, tabella di tutti i libri del pen name anche senza vendite con formati, KENP, royalty, quota, variazione, Ads, netto, tendenza, prima e ultima vendita, link a Vendite filtrato sul libro; andamento per formato, per mercato, per collana, per account). Funzioni pure in `src/lib/kdp-pen-names.ts` (`penNameTable`, `penBookRows`); i libri senza autore finiscono in «Pen name non letto». Tool MCP `get_kdp_pen_names`. Sotto-tab «Anagrafica» (`/kdp/pen-name/anagrafica`, `PenTabs`): modello `KdpPenName` (`name` univoco uguale a `KdpBook.author`; titolare, sito, email, pagina autore Amazon, Instagram, Facebook, TikTok, lingue, generi, bio, note; RLS), validato da `penProfileSchema`; `penRegistry` unisce gli autori dei libri e le anagrafiche salvate. Una scheda per pen name; il clic apre la finestra con l'anagrafica modificabile (`savePenName`) e i libri pubblicati (almeno un formato online e ancora sul Bookshelf) con i formati (`BookFormats`), gli altri in un elenco a parte. Tool MCP `list_kdp_pen_name_profiles`, `save_kdp_pen_name_profile`.
- Grafici SVG senza librerie (`src/components/sales/charts.tsx`), larghi quanto il contenitore (ResizeObserver) così il testo resta a 11 px: colonne impilate con 4 px di raccordo e 2 px di stacco, linee da 2 px con punto finale cerchiato, griglia a filo continuo, etichette solo su picco e ultimo valore, tooltip su hover e focus, legenda per ≥ 2 serie, tabella in ogni pannello. Colori dei formati negli slot categoriali `--series-1…4` (validati, ordine fisso: eBook, cartaceo, rigida, KENP), mappa di calore a una tinta (`--chart-1` con opacità crescente).
- **Torte** (`Donut` in `charts.tsx`): ciambelle con 2 px di stacco tra le fette, totale nel foro (al passaggio del mouse o del focus la quota e l'etichetta della fetta) e legenda a elenco con valore assoluto e percentuale di ogni voce, che porta tutti i numeri per tastiera e lettori di schermo; in più la tabella del pannello. «Top 5 titoli» (`topBookShares`): i cinque libri migliori nella misura scelta (royalty, copie o pagine KENP) con periodo e filtri correnti, più «Altri» con il resto (colori `--series-1…5`, «Altri» neutro `--series-other`, tutti ≥ 3:1 sulla superficie in chiaro e in scuro); il clic su una fetta o su una voce della legenda filtra la pagina su quel libro, come la tabella libri. «Per formato» (`sourceShares`, `metricSources`) sostituisce la barra «Mix per formato»: eBook, cartaceo, copertina rigida e KENP con i colori fissi dei formati; con «Copie» il KENP esce (non ha copie), con «Pagine KENP» la fonte è una sola e al posto della torta c'è una nota. **Valori negativi**: i resi possono portare sotto zero il saldo di un libro o di un formato; la torta disegna solo i valori positivi e le quote sono calcolate su di essi, una voce con saldo negativo resta in legenda con il valore reale, la quota «fuori dalla torta» e il campione sbiadito, e sotto i titoli c'è la somma dei saldi negativi esclusi. Un libro con saldo zero o negativo non entra nei cinque. Stati vuoti: nessun valore positivo nel periodo, nessun formato selezionato per la misura, nessun reso.
- **Periodi** (`SALES_PERIODS`, `periodRange`, `comparisonRange` in `src/lib/kdp-sales.ts`, condivisi con Pen name): Oggi (`period=today`, primo della lista), mese corrente, 30/90 giorni, 12 mesi, anno in corso, tutto lo storico, personalizzato. «Oggi» è il giorno di Europe/Rome (`todayIn(DEFAULT_TIME_ZONE)`) e si confronta con ieri; il mese corrente con gli stessi giorni del mese prima, gli altri con il periodo di pari durata appena prima. Con un giorno solo la granularità è giorno (una colonna), le royalty cumulate e la media per giorno della settimana spariscono e al posto della media giornaliera la tile dice se KDP ha già dati del giorno (i report arrivano con qualche ora di ritardo, «Dati parziali») o qual è l'ultimo giorno con dati. Previsione e obiettivo del mese non seguono il periodo.
- **Solo resi** (`neg=1`, casella «Solo resi (movimenti negativi)» nei filtri): KDP sottrae i resi nel giorno in cui avvengono, quindi copie, KENP e royalty possono essere negative. `negativeMovements` tiene, per ogni riga con almeno un valore sotto zero, solo le parti negative e le rende positive (copie rese, pagine stornate, royalty perse; la vendita di un altro formato nella stessa riga si scarta). Tutta la pagina lavora su questi record: indicatori (con i colori invertiti, più resi è peggio, e il numero di movimenti al posto della royalty media per copia), andamento, torte, mercati, collane, tabella libri, calendario; in più l'elenco «Movimenti negativi» (giorno, libro, mercato, copie, KENP, royalty, i primi 200). Spariscono Ads, previsione, obiettivo, read-through, storico prezzi e curve di lancio, che non hanno senso sui resi.
- Tool MCP `get_kdp_sales` (totali per mese, mercato, formato e libro con ASIN in un intervallo; `byFormat` dà royalty, copie o pagine e le quote percentuali sui valori positivi, come le torte; `byBook` è ordinato per royalty, quindi i primi cinque sono i titoli migliori; per oggi `from` = `to` = data di Europe/Rome; `negativeOnly` applica `negativeMovements` ed elenca i movimenti, al più 500).

## Due account KDP

- Gli import del Bookshelf e dei Report non hanno un account predefinito. La pagina d'import chiede al server quale account conosce già quei dati (`detectBooksAccount` per gli id KDP dei libri, `detectSalesAccount` per i `titleKey` dei report, riconosciuti dalle vendite già importate o dagli ASIN dei libri) e lo preseleziona; se nessuno li conosce (primo import di un account) la scelta resta all'utente e "Importa" è disattivato finché non sceglie.
- Le Server Action rifiutano l'import se i dati sono già associati in maggioranza all'altro account (`accountMismatch` in `src/lib/kdp-accounts.ts`): eviterebbe di segnare come mancanti i libri dell'account giusto o di sovrascriverne le vendite nel periodo.
- Ordine consigliato per collegare un account nuovo: prima il Bookshelf, poi i Report, così le vendite vengono riconosciute dagli ASIN.

## Preferito unico, titoli senza libro, dati vecchi

- **Preferito «RDL KDP»** (`src/lib/kdp-launcher.ts`): un solo bookmarklet che, dal nome dell'host, esegue lo scraper del Bookshelf o il collector dei Report, e altrove spiega quale pagina aprire. Su Amazon imposta `window.name = "rdl-kdp-sync"` (sopravvive alle navigazioni fra siti): le pagine d'import lo leggono (`src/lib/kdp-sync.ts`) e concatenano i due passi in una **sincronizzazione completa**. Dopo il primo import l'app segna il passo e l'account in `localStorage` (`kdp.sync`, scade dopo un'ora) e porta la scheda sull'altra pagina Amazon (`SyncNextStep`, conto alla rovescia di 5 s, «Aspetta» lo ferma); lì lo stesso preferito fa il secondo import, con l'account già preselezionato se il riconoscimento non dice altro. Al secondo import il record si cancella, `window.name` si svuota e un toast conferma. I preferiti specifici non concatenano. I dialog d'import lo propongono per primo (`BookmarkletStep`) e tengono anche il preferito specifico della pagina; «Non riesco a trascinarlo» copia l'URL `javascript:` da incollare in un preferito creato a mano.
- **Estensione «RDL KDP Sync»** (`extension/`, zip in `public/extension/`, pagina `/kdp/estensione`): Manifest V3 per Chromium (Chrome, Edge, Brave, Vivaldi, Opera, Comet) e Firefox (`pnpm extension:build` genera il manifest Firefox e gli zip). Il content script `bridge.js` sulle pagine dell'app marca `document.documentElement.dataset.rdlKdpExtension` e inoltra via `window.postMessage` i messaggi `rdl-kdp:sync|progress|result|done` al background, che apre Bookshelf e Report in schede non attive, inietta `scripts/books.js` e `scripts/sales.js` (generati da `scraperSourceWith`/`salesCollectorSourceWith` con hook `deliver`/`fail`/`progress`/`onPage`; test anti-deriva `kdp-extension-scripts.test.ts`) e rimanda l'`hash` di ogni passo. Nell'app `src/lib/kdp-extension.ts` (`useKdpExtension`, `runExtensionSync`) e il pannello `ExtensionSync` nei dialog d'import: account scelto nell'app (ricordato in `localStorage` `kdp.extension.account`), import tramite le stesse Server Actions dei preferiti (`importKdpBooks`, `importKdpSales`), quindi stessi controlli di account. Vendite incrementali: l'app chiede all'estensione di leggere i Report dal primo giorno di `SALES_SYNC_MONTHS` (3) mesi fa (`salesSyncFrom`, action `getSalesSyncWindow`; mai oltre l'ultimo import, tutto la prima volta o con la casella «rileggi tutto lo storico»); il collector accetta un `from` (hook `from`, `globalThis.__rdlSalesFrom` impostato dal background prima dell'iniezione) e consegna un payload con quel `from`, anche vuoto, così l'import sostituisce solo quel periodo. Lo scraper del Bookshelf (1.0.8) aspetta che la tabella cambi confrontando numero di righe, prima e ultima riga, poi che resti ferma mezzo secondo, e manda l'avanzamento pagina per pagina con i secondi trascorsi (`progress`); test con un Bookshelf finto in `e2e/kdp-bookshelf-scraper.spec.ts`. Le schede KDP si aprono in primo piano (in secondo piano i browser rallentano i timer e lo scraper del Bookshelf diventa lentissimo); fra un passo e l'altro la scheda dell'app torna attiva. Login richiesto da KDP → scheda lasciata aperta ed errore nel passo. `chrome.storage.local.stepUrls` sostituisce gli URL KDP nei test (`e2e/extension.spec.ts`, contesto persistente con l'estensione e server finto locale).
- **Aggiornamento automatico e avvisi vendite** (estensione 1.0.5, sezione in `/kdp/estensione`): in ogni browser si attiva per un account (`enableKdpAutoSync` emette un token, salvato solo come SHA-256 in `AppSetting` `kdp.autosync.<account>`; riattivare lo ruota), e la pagina lo passa all'estensione (`rdl-kdp:autosync` get/set/run via `bridge.js`, `chrome.storage.local.autoSync`). Ogni ora un `chrome.alarms` fa leggere al background i Report degli ultimi 3 giorni in una scheda non attiva (il collector usa solo gli endpoint JSON dei Report, quindi non serve il primo piano; login richiesto → la scheda si chiude e l'errore va nello stato) e manda l'hash a `POST /api/kdp/autosync` con `Authorization: Bearer` (escluso dal proxy di Auth.js); `GET` dà account e `from`. Un controllo a mano e uno orario non si sovrappongono (`busy`). L'import è `importSalesHash` (`src/server/kdp-sales-import.ts`), lo stesso dell'action `importKdpSales`: prima di sostituire le righe legge quelle esistenti degli ultimi 7 giorni e `newSales` (`src/lib/kdp-sale-alerts.ts`) calcola le copie in più per giorno, titolo e marketplace (mai al primo import di un account, mai valori negativi delle revisioni KDP). Se ci sono e il bot Telegram è collegato, `saleAlertMessage` invia un messaggio (titolo dal libro importato, alias o ASIN), anche per gli import a mano; `AppSetting` `kdp.salesAlerts` = `off` li spegne. L'esito di ogni controllo resta in `lastRun` (server e estensione). Test: `e2e/extension-autosync.spec.ts` (fixture condiviso in `e2e/extension-fixture.ts`).
- **Classifica e valutazioni Amazon** (estensione 1.0.6, modello `KdpRank`: libro, formato, ASIN, marketplace, giorno, BSR e categoria, numero di valutazioni e media; unico per ASIN, marketplace e giorno, RLS attiva): una volta al giorno, dopo un controllo orario, il background chiede a `GET /api/kdp/autosync/ranks` le pagine prodotto dei formati online dell'account (massimo 150, URL da `amazonUrl`), le scarica con la sessione del browser a 4 secondi l'una dall'altra (permessi host sui domini Amazon) e manda a `POST` solo i pezzi di HTML attorno alle etichette del BSR e a `acrCustomerReviewText`/`acrPopover`, a gruppi di 10; un controllo anti-robot ferma il giro fino al giorno dopo. Il server li legge con `src/lib/amazon-rank.ts` (etichette in tutte le lingue Amazon, test anti-deriva con `background.js`), salva la lettura del giorno e, se le valutazioni sono aumentate rispetto all'ultima lettura precedente, avvisa su Telegram (`telegram.job.reviews`). In Libri ogni formato mostra BSR, valutazioni e la variazione sulla settimana prima (`getBookRanks`). «Leggi classifica e valutazioni» in `/kdp/estensione` lancia il giro subito; `chrome.storage.local.rankUrls` lo punta a un server finto nei test.
- **Titoli senza libro**: le famiglie di titoli dei Report (`titleKey`) che nessun libro importato possiede si chiamano «Titolo non importato». Modello `KdpTitleAlias` (`account`, `titleKey` univoci; `bookId` oppure `title`, vincolo CHECK): l'alias a un libro somma le vendite a quel libro, l'alias a un titolo libero le intitola. Si imposta dalla tabella libri della pagina Vendite («Assegna titolo») o col tool MCP `set_kdp_title_alias`; attività annullabile (`UndoOp` `kdpAlias`). Un banner in Vendite conta i titoli senza libro per account: se il Bookshelf è stato importato dopo le vendite (`booksImportedAt` in `SalesData`) spiega che quei titoli non sono più su KDP e vanno nominati a mano, altrimenti rimanda all'import; «Mostra» restringe la tabella dei libri a quei titoli, i cui ASIN sono link al sito Amazon dove il titolo ha venduto di più.
- **Dati vecchi** (`src/lib/kdp-freshness.ts`): vendite più vecchie di 7 giorni o libri più vecchi di 30 compaiono in Oggi («Dati KDP da aggiornare») e come badge accanto all'ultimo import in Vendite. Un account mai importato del tutto non viene segnalato.

## Riepilogo settimanale, incassi, export fiscale, obiettivi

- **Bonifici per mercato**: KDP paga ogni mercato con un bonifico a parte, nella valuta del mercato. `getMonthlyRoyalties` restituisce anche `markets` (royalty per mercato) e `payoutTransfers` li elenca con la valuta (`PAYOUT_CURRENCY`); la tabella di `/kdp/incassi` li mostra in un `<details>` per riga e le schede «In arrivo» contano i bonifici. Gli importi restano stime in EUR; cambio e soglie minime di pagamento non sono modellati.
- **Riepilogo** `/riepilogo?week=` (settimana domenica–sabato, come il calendario KDP): card completate (`completedAt` nella settimana) e create, scadute e in scadenza nella prossima, attività KDP della settimana con stato, vendite della settimana contro la precedente per account con i 5 libri migliori, avanzamento degli obiettivi del mese. Query in `src/server/queries/review.ts`; tool MCP `get_weekly_review`. Link nel menu utente.
- **Incassi** `/kdp/incassi` (scheda KDP): KDP paga le royalty di un mese circa 60 giorni dopo la sua fine (`PAYOUT_DELAY_MONTHS`, `src/lib/kdp-finance.ts`): per ogni mese e account la data attesa (fine del secondo mese successivo) e lo stato pagato o in arrivo, con le somme in arrivo per data. Sezione «Bonifici dell'anno (per il 730)» (`?anno=`, di default l'anno precedente): principio di cassa, i bonifici con data di pagamento nell'anno solare per account (`yearTransfers`, `transferYears`), ricevuti e ancora in arrivo, con il dettaglio per mercato e valuta; export Excel `/api/kdp/export-bonifici?year=` (totali per account e bonifici); `get_kdp_payouts` accetta `year`. Gli importi sono le stime EUR dei report, non quanto accreditato in banca. Tool MCP `get_kdp_payouts`.
- **Export fiscale**: `GET /api/kdp/export?year=` genera con `exceljs` un file Excel con il dettaglio per mese, account e mercato (copie per formato, KENP, royalty per formato) e i totali mensili con la data di pagamento attesa. Richiede la sessione.
- **Obiettivi**: target mensile di royalty per account in `AppSetting` `kdp.goal.<account>` (`setKdpGoal`, tool MCP `set_kdp_goal`). In Vendite la tile «Obiettivo del mese» mostra royalty del mese in corso, percentuale e la previsione a fine mese (sotto); nel Riepilogo la proiezione è al ritmo attuale (`goalProgress`). Con «Tutti gli account» somma i target impostati.
- **Previsione del mese** (`src/lib/kdp-forecast.ts`, tile in Vendite che segue i filtri account, libro, mercato e formato ma non il periodo): royalty del mese fino all'ultimo giorno con dati, più i giorni restanti a un ritmo che mescola il ritmo del mese (peso = giorni coperti / giorni del mese) e la base storica, cioè la retta dei minimi quadrati sugli ultimi 3 mesi completi estrapolata al mese corrente (mai sotto zero; i mesi prima del primo report non contano come zero). Senza storico vale il ritmo, senza dati del mese vale la base. La riga sotto mostra finora, ritmo, media e trend mensile; il confronto è con il totale del mese scorso.

## KDP in Oggi, nel calendario e nella ricerca

- **Oggi**: sezione «Settimana KDP» con le attività della settimana corrente (fuso `DEFAULT_TIME_ZONE`), spuntabili con aggiornamento ottimistico; le fatte restano barrate.
- **Calendario**: nella cella del lunedì di ogni settimana un chip «KDP: N da fare» con le attività della settimana KDP (domenica–sabato) che contiene quel lunedì, che porta a `/kdp?week=`; non compare con un filtro per board o etichetta attivo.
- **Ricerca** (`/search`): oltre a card e board, libri KDP (titolo, collana, ASIN tramite `formats::text ILIKE`) con link a `/kdp/libri?q=`, e attività KDP (titolo, note) con link al mese del calendario.

## Spesa Amazon Ads e margine netto

- Amazon Ads non ha un export automatico utilizzabile: dalla console (una per mercato, nella sua valuta) si esporta il report «Prodotto pubblicizzato» con dettaglio giornaliero, CSV o Excel, e si carica in `/kdp/ads/importa`. `src/lib/kdp-ads.ts` riconosce le intestazioni inglesi e italiane, le date nei vari formati e i numeri con virgola o punto; `POST /api/kdp/ads/parse` legge il file (CSV, o xlsx con `exceljs`) e indica l'account dagli ASIN; `POST /api/kdp/ads/import` sostituisce, nel periodo del report, le righe dell'account per gli stessi ASIN e valuta. Modello `KdpAdSpend` (giorno, valuta, campagna, ASIN, impression, clic, spesa, vendite attribuite, ordini).
- La spesa resta nella valuta del report e viene convertita in EUR con i tassi in `AppSetting` `kdp.fx` (default in `DEFAULT_FX`, modificabili dalla pagina d'import con `setKdpFxRates`).
- In Vendite, quando ci sono dati Ads: tile Spesa Ads, Netto (royalty meno spesa), ACoS (spesa su vendite attribuite) e spesa su royalty; colonne Ads e Netto nella tabella libri (un libro pubblicizzato ma senza vendite compare lo stesso); pannello «Pubblicità» con spesa e royalty nel tempo. Gli ASIN si riconducono allo stesso libro delle vendite (libro importato, alias o famiglia di titoli). `get_kdp_sales` espone `adSpend`, `acosPercent` e per libro `adSpend` e `net`.

## Collane e prezzi

- **Volume**: `volumeNumber` (`src/lib/kdp-series.ts`) legge il numero dal titolo («Libro 2», «Vol. 3», «Volume III», «#4», un numero finale non anno); `KdpBook.volume` lo sovrascrive a mano (campo «vol.» nella pagina Libri, `setKdpBookVolume`, tool MCP `set_kdp_book_volume`, annullabile).
- **Read-through** (`readThrough`): per collana e account, i volumi in ordine con le copie del periodo e il rapporto con il volume precedente; pannello in Vendite, solo per collane con almeno due volumi numerati.
- **Storico prezzi**: modello `KdpPriceHistory`; a ogni import del Bookshelf, per ogni formato con prezzo, si registra una riga quando il prezzo differisce dall'ultimo registrato (il primo import dopo l'introduzione fa da base). In Vendite, con un libro selezionato, il pannello «Storico prezzi» mostra ogni cambio con copie e royalty medie al giorno nei 14 giorni prima e dopo (`priceImpacts`).

## Collane (gestione delle serie)

- Voce **Collane** nel menu principale (`/collane`, dettaglio `/collane/[seriesId]`), costruita sopra i dati KDP senza duplicarli. Modelli `KdpSeries` (nome, account e pen name unici per collana, `kdpName` = nome della serie sul Bookshelf in minuscolo, stato `active`/`paused`/`completed`, volumi previsti, lingua, genere, descrizione, note; unico `(account, kdpName)`) e `KdpSeriesBook` (libro pianificato o in lavorazione: titolo, volume, stato `idea`/`working`/`ready`/`published` = Idea, In lavorazione, Pronto, Pubblicato, uscita prevista; `bookId` unico verso `KdpBook`, `taskId` verso `KdpTask`, `cardId` verso `Card`, note). Migrazione `kdp_series`: vincoli CHECK su account, stati e numeri, RLS attiva come gli altri modelli KDP. `KdpBook.publishedAt` (data, nullable) è la data di pubblicazione impostata a mano.
- **Appartenenza**: un libro del Bookshelf sta in una collana se ha una voce `KdpSeriesBook` (aggiunto a mano, anche senza serie su KDP, o con dettagli) oppure se è dello stesso account e la sua serie KDP, normalizzata, è il `kdpName` della collana. La collana è rigida: un libro di un altro account viene rifiutato; un autore diverso dal pen name della collana è solo segnalato. Un libro pianificato si collega al `KdpBook` quando esce (proposta automatica con `matchScore` sui libri dello stesso account senza voce, pulsante «Collega»): da lì stato, formati e date seguono KDP; il volume pianificato passa a `KdpBook.volume` se il titolo non ne ha uno.
- **Data di pubblicazione**: il Bookshelf non la espone e lo scraper (`kdp-bookmarklet.ts`) legge solo titolo, serie, autore, formati, stato, ASIN e prezzo. `publicationDate` (`src/lib/kdp-series-catalog.ts`) usa la data a mano, altrimenti la prova più precoce che il libro era online: la settimana dell'attività Reale «Online: …» creata dall'import (`onlineWeeks`, per ASIN nelle note o titolo; esiste solo dalle uscite viste dopo l'automazione) o il primo giorno di vendita sugli ASIN del libro (`firstSales`); se coincide col primo giorno dei report dell'account vale «entro il». Lo storico prezzi non serve (il primo import fa da base, non dice quando il libro è uscito).
- Pagina indice: schede per collana con account, pen name, pubblicati su previsti, in lavorazione, ultima uscita e prossima prevista; filtri testo, account e stato; tabella «Serie su KDP da aggiungere» con le serie del Bookshelf non coperte (`importKdpSeries`: nome con iniziali maiuscole, pen name più frequente), e il conteggio dei libri senza serie. Dettaglio: dati della collana (modifica, eliminazione con conferma), tabella dei libri in ordine di lettura (volume, poi data, poi titolo) con stato, data e fonte, formati (`BookFormats`), card e attività del calendario collegate (o la prima card confermata del libro), «Aggiungi dal Bookshelf» e «Libro in lavorazione».
- Funzioni pure in `src/lib/kdp-series-catalog.ts` (`buildCatalog`, schemi zod), query in `src/server/queries/kdp-series.ts`, Server Actions in `src/server/actions/kdp-series.ts` (`saveKdpSeries`, `deleteKdpSeries`, `importKdpSeries`, `saveKdpSeriesBook`, `deleteKdpSeriesBook`); creazioni, modifiche e rimozioni dei libri passano dallo storico e si annullano (`UndoOp` `restoreKdpSeriesBook`), l'eliminazione di una collana no. Tool MCP `list_kdp_series`, `save_kdp_series`, `import_kdp_series`, `delete_kdp_series`, `save_kdp_series_book`, `delete_kdp_series_book`.

## Da pubblicare (libri nelle cartelle di lavoro)

- Sottovoce **Da pubblicare** della sezione KDP (`/kdp/da-pubblicare`). Modello `KdpFolderBook`: un libro (o una sua edizione) trovato nelle cartelle dell'autore, unico per `(source, key)`, con titolo, percorso, mercato, account e pen name previsti, `stage` (`ready`/`working`/`idea`/`stopped`), fase, uscita prevista, note. Vincoli CHECK e RLS come gli altri modelli KDP.
- **Lo stato non è salvato**: `folderBookState` (`src/lib/kdp-unpublished.ts`) confronta il libro con il Bookshelf di tutti gli account, prima per ASIN poi per titolo (`sameTitle`: titolo uguale, o seguito da un sottotitolo dopo un separatore, così «Titolo» non vale per «Titolo 2»). È pubblicato se un formato è online, anche per i libri spariti dall'ultimo import (`missingSince`), o se la cartella stessa lo dichiara (`online`, utile quando l'import è più vecchio dell'uscita). Una bozza su KDP resta «da pubblicare», segnalata. Ogni import del Bookshelf aggiorna quindi l'elenco da solo.
- `override` (`published`/`unpublished`/`hidden`) è la correzione dell'utente: vince sul confronto, resta alle scansioni successive e si annulla dallo storico.
- **Scansione**: il server non vede il disco del PC. La fa Claude sul computer e la salva con il tool MCP `import_kdp_folder_books` (una chiamata per cartella; `complete: true` toglie i libri non più presenti in quella cartella). Lettura con `list_kdp_unpublished_books`, correzioni con `set_kdp_folder_book_state`. Il repo è pubblico: titoli inediti e percorsi stanno solo nel database.

## Social: calendari dei canali

**Canali.** Una sola voce di menu «Social» (`/social`) raccoglie i calendari editoriali dei canali social, uno per canale, ognuno con pagina, rubriche, piano e «Da fare» propri: **Robotti & Robotte** (`robotti`), **Rosario Di Leva scrittore** (`scrittore`, profilo Instagram), **Ufficio Relazioni** (`ufficio-relazioni`), **Squadra Corta IT** (`squadra-corta-it`) e **Squadra Corta EN** (`squadra-corta-en`). I canali stanno nel codice: `PROJECTS` in `src/lib/content.ts` dice per ognuno nome, piattaforme, fasce e se conta il ciclo A/B/C/D (Robotti: TikTok, YouTube, Instagram, 13:00 e 19:00, ciclo; scrittore: solo Instagram, 18:00, niente ciclo; Ufficio Relazioni: TikTok, YouTube Short e Instagram Reel, 18:00, niente ciclo; Squadra Corta IT/EN: solo YouTube, 13:00 e 19:00, ciclo). Per aggiungere un canale basta una voce in `CONTENT_PROJECTS`/`PROJECTS` (e `DEFAULT_PLANS`): il database controlla solo il formato della chiave del canale (`ContentRubric.project`), della fascia (`ContentPiece.slot`, «HH:MM») e della piattaforma (`ContentLayer.platform`), migrazione `social_channels`; l'elenco valido lo controllano zod e le azioni. Lo stesso vale per una piattaforma nuova (`PLATFORMS`, `PLATFORM_LABELS`, `DETAILS_SCHEMAS`; Facebook, LinkedIn, Threads e X sono già nel vocabolario, con la sola didascalia) e per una fascia nuova (`SLOTS`).

**Ufficio Relazioni.** Sei rubriche (`ur-riavvolgi`, `ur-frase-pronta`, `ur-bandierina`, `ur-chat`, `ur-pausa-caffe`, `ur-posta`; codici `ur-riav001`, `ur-frase001`, …) e un piano lun-ven alle 18:00 dall'11/01/2027 (`OFFICE_DEFAULT_PLAN`, usato finché non se ne salva uno); «Posta della Macchinetta» è fuori dal piano, esce quando c'è posta. Ogni scheda nuova nasce con TikTok, YouTube Short e Instagram Reel; quelle create prima tengono i soli layer che avevano, gli altri si attivano dalla scheda. La migrazione `office_channel_1800` aggiunge le rubriche mancanti e porta alle 18:00 schede e piano salvato, senza toccare gli orari fissati a mano.

Il calendario di una scheda è quello della sua rubrica: una scheda non cambia calendario e la fascia deve essere del suo calendario. Il valore della rubrica è la chiave primaria, unico fra tutti i canali (per Squadra Corta IT ed EN servono valori diversi, es. `highlights-en`). Il piano di Robotti resta in `content.plan`, quello degli altri canali in `content.plan.<canale>` (default `DEFAULT_PLANS`: Robotti e scrittore il loro piano, i canali nuovi nessuno). Le schede dello scrittore nascono con un solo layer Instagram, con il tipo (Post, Carosello, Reel, Storia) preso dalla rubrica; quelle dei canali senza regole proprie con un layer per piattaforma del canale, tipo scelto nella scheda. Un canale senza rubriche mostra un invito a crearle e disabilita «Nuova scheda».

Pagine `/social/<canale>?view=settimana|mese|elenco&date=AAAA-MM-GG` e `/social/<canale>/da-fare` (`src/app/(app)/social/[channel]/`, `notFound` per un canale sconosciuto), tramite `ContentCalendarPage`/`ContentTodoPage` (`src/components/content/content-pages.tsx`); il canale attivo arriva ai componenti client col contesto `useContentProject`. Il selettore `ChannelSwitcher` (link, uno per canale, che tengono la linguetta Calendario o Da fare) salva il canale nel cookie `social-channel`; `/social` riapre quello, altrimenti Robotti. `next.config.ts` reindirizza in modo permanente `/robotti` e `/scrittore` (con sotto-percorsi e query) alle nuove URL, per link, segnalibri e messaggi Telegram già inviati. I tool MCP con elenchi, slot, rubriche e piano prendono `progetto` (uno dei canali, `robotti` di default, descrizione generata da `PROJECTS`); quelli per codice valgono per tutti. Il promemoria Telegram manda un messaggio per canale con voci da fare, col link alla sua pagina «Da fare»; ogni canale si esclude dal promemoria con la casella del riquadro «Promemoria Telegram» nella sua pagina «Da fare» (`setChannelReminder`, `AppSetting` `content.reminder.muted`, array di canali). `/oggi` elenca solo i canali con voci in sospeso, ognuno col suo link; `/fatto` lavora per codice su tutti.

Specifica di Robotti & Robotte: `docs/specifiche-calendario-contenuti.md`.

- **Modello**: `ContentPiece` (scheda; `code` unico, chiave di ogni operazione MCP; `status` manuale da `idea` a `pronto` o `scartato`, vincolo CHECK), `ContentLayer` (uno per piattaforma, `@@unique([pieceId, platform])`; campi comuni in colonne, campi della piattaforma in `details` JSON validato con zod per piattaforma), `ContentMetric` (rilevazioni che si accumulano), `ContentHistory` (chi, quando, cosa), `ContentRubric` (valore stabile, nome, colore; seminate nella migrazione). RLS su tutte. Il piano settimanale sta in `AppSetting` `content.plan` (default `DEFAULT_PLAN` finché non si salva).
- **Logica pura** in `src/lib/content.ts`: ciclo A/B/C/D dalla settimana del 2 novembre 2026 (`cycleWeekOf`), layer di default per rubrica e fascia, stato mostrato `programmato`/`pubblicato` calcolato dai layer attivi con «in parte» se disallineati (`effectiveStatus`), slot del piano con rotazione e «attivo dal» (`plannedSlots`) e slot vuoti (`emptySlots`: a parità di giorno e fascia una scheda della rubrica prevista riempie il suo slot, le altre riempiono quelli rimasti; scartate e archiviate non riempiono), voci «Da fare» (`todoItems`, identificate da `todoKey`), orari in Europe/Rome (`zonedInstant`, `isoInZone`). Il ciclo A/B/C/D segue le settimane da lunedì a domenica; la vista Settimana mostra invece 7 giorni da `?date=` (di default da ieri, quindi si sposta ogni giorno), le frecce spostano di 7 giorni.
- **Azioni** (`src/server/actions/content.ts`): `saveContentPiece` crea o aggiorna per codice (parziale, idempotente; alla creazione i layer di default con orario previsto = data + fascia; spostando la scheda si spostano gli orari dei layer non modificati a mano), `updateContentLayer`, `addContentMetric`, `recordContentVotes`, `moveContentPiece`, `archive`/`restoreContentPiece` (niente cancellazioni), `duplicateContentPiece`, `saveContentRubric`, `saveContentPlan`. L'autore è `claude` quando la chiamata arriva via MCP (`getMcpUser`), altrimenti `rosario`; ogni modifica scrive la cronologia.
- **MCP** (`src/server/mcp/content-tools.ts`): `calendario_elenco`, `calendario_slot_vuoti`, `contributo_leggi`, `contributo_salva`, `layer_aggiorna`, `metriche_aggiungi`, `voto_registra`, `contributo_archivia`, `contributo_ripristina`, `rubriche_elenco`, `rubrica_salva`, `piano_leggi`, `piano_salva`. Campi in italiano come nella specifica, schemi `strict` (un campo sconosciuto è un errore), date-ora restituite con il fuso di Roma; ogni scrittura restituisce la scheda completa con la cronologia.
- **UI** (`src/components/content/`): vista Settimana con due fasce, schede trascinabili (aggiornamento ottimistico con rollback) e segnaposto tratteggiati degli slot vuoti che creano la scheda già compilata; vista Mese a pallini per rubrica; vista Elenco con filtri, ordinamento e archiviate; interruttori delle piattaforme del canale su schede, badge e segnaposto; scheda di dettaglio con linguette per layer, pulsanti Copia sui testi da pubblicare, checklist di pubblicazione, voti con totale, rilevazioni (ultima e storico) e cronologia; finestre Rubriche e Piano; ogni cella ha «Aggiungi» (titolo e rubrica, codice successivo del prefisso della rubrica, `addContentPiece`). Sotto-tab «Da fare» (`/social/<canale>/da-fare`, badge col numero aperto): spuntare «Da programmare» o «Commento da fissare» aggiorna il layer (programmato, commento fissato); le altre voci sono solo ricordate come fatte in `AppSetting` `content.todo.done` (`[{ key, at }]`, ultimi 90 giorni) e si rimettono da «Fatte».
- **Promemoria Telegram**: ogni giorno dalle 11:00 (Europe/Rome) un messaggio con le voci «Da fare» di oggi e gli arretrati non spuntati (`src/lib/content-reminder.ts`: `reminderItems`, `reminderMessage` in HTML sotto i 4096 caratteri, `reminderDue`). Se non c'è niente non scrive. Il bot si collega dalla sezione «Promemoria Telegram» del sotto-tab: token di @BotFather, chat privata presa da `getUpdates` dopo /start (`connectTelegram`); token, chat e nome del bot stanno in `AppSetting` (`telegram.*`), nessuna variabile su Vercel. «Invia ora una prova» manda subito la lista senza contarla come invio del giorno. Lo scheduler è `pg_cron` su Supabase (fuori dalle migrazioni Prisma, perché il Postgres locale e di CI non ha l'estensione): ogni ora, con `pg_net`, chiama `POST /api/cron/content-reminder` con `Authorization: Bearer` uguale ad `AppSetting` `cron.secret` (confronto a tempo costante, minimo 32 caratteri). L'endpoint invia una volta sola al giorno (`content.reminder.lastSent`) e recupera un'ora saltata più tardi nella giornata. `TELEGRAM_API_URL` punta i test a uno stub.
- **Bot Telegram** (sezione «Bot Telegram» in `/connections`, collegamento condiviso col promemoria): `pg_cron` chiama ogni ora `POST /api/cron/hourly` (il vecchio `/api/cron/content-reminder` lo riesporta), che esegue `runHourlyJobs` (`src/server/telegram-jobs.ts`): promemoria alle 11, riepilogo vendite alle 21 (`summaryMessage` in `src/lib/kdp-digest.ts`: per account copie, royalty e KENP del giorno, confronto con lo stesso giorno della settimana prima, mese, libro migliore, account non aggiornati oggi), allarmi alle 9 (`anomalies`: libro fermo da N giorni dopo almeno M copie nei 30 prima, KENP in calo oltre la soglia sulla settimana prima con almeno 300 pagine, Ads oltre X € in 7 giorni senza copie; solo account importati negli ultimi 3 giorni, giudicati fino a ieri; lo stesso allarme non si ripete per 7 giorni, registro in `telegram.anomalies.log`). Ogni messaggio parte una volta al giorno e recupera l'ora saltata; ognuno si spegne con `telegram.job.*` = `off` (l'avviso vendite usa `kdp.salesAlerts`); soglie in `telegram.anomalyThresholds`. Comandi e cattura: al collegamento (e a ogni giro orario se manca) `setWebhook` punta a `POST /api/telegram/webhook` con `secret_token` salvato in `telegram.webhookSecret` (solo https, o con `TELEGRAM_API_URL` nei test); il webhook accetta solo la chat collegata, e `parseBotMessage` (`src/lib/telegram-commands.ts`) distingue `/oggi`, `/vendite`, `/fatto <codice>`, `/aiuto` dal testo libero, che diventa una card nella lista `telegram.captureList` (prima riga titolo, il resto descrizione). Il bot agisce con le stesse Server Actions tramite `runAsMcpUser`, con attore `telegram` nello storico.
- **Metriche YouTube automatiche** (sezione «YouTube» in `/connections`): chiave della YouTube Data API v3 salvata in `AppSetting` `youtube.apiKey` dopo una chiamata di prova (`saveYouTubeKey`). Ogni giorno dalle 6:00 il giro orario (`runHourlyJobs`, anche senza bot Telegram) chiama `videos?part=statistics` a gruppi di 50 per i layer YouTube attivi e pubblicati con un link valido (`youtubeVideoId`: watch, youtu.be, shorts, live, embed) e aggiunge una `ContentMetric` per layer con visualizzazioni, like e commenti; esito in `youtube.lastRun`. «Aggiorna ora» lo lancia subito. `YOUTUBE_API_URL` punta i test a uno stub. TikTok e Instagram restano a mano: servono account business e app approvate.
- **Backup completo** (sezione «Backup» in `/connections`): `buildBackup` (`src/server/backup.ts`) mette in uno zip un JSON per ogni modello Prisma (`Prisma.ModelName`) più `manifest.json`; restano fuori le tabelle OAuth e le impostazioni con credenziali (`isSecretSetting`: token del bot, segreto del webhook e di pg_cron, chiave YouTube, token di Drive, token dell'estensione); gli allegati sono righe con l'URL, non file. `GET /api/backup` lo scarica (sessione). Backup settimanale su Google Drive con l'account del proprietario: `/api/google-drive/connect` avvia il consenso con il client OAuth del login (`AUTH_GOOGLE_ID`, scope `drive.file`, `access_type=offline`, stato in un cookie), `/api/google-drive/callback` scambia il codice e salva il refresh token in `google.drive.refreshToken` (il redirect `<origin>/api/google-drive/callback` va autorizzato nella console Google). Il giro orario fa il backup la domenica dalle 3 (`backupDue`, una volta, recupera una settimana saltata), lo carica nella cartella «RDL Productivity backup» creata dall'app (multipart) e tiene gli ultimi 12; esito in `backup.lastRun` e su Telegram. Un service account non va bene con un Gmail personale (0 GB di spazio, solo Drive condivisi Workspace). `GOOGLE_AUTH_URL`, `GOOGLE_TOKEN_URL`, `GOOGLE_API_URL` puntano i test a uno stub.

## Automazioni dall'import del Bookshelf

- `statusTransitions` confronta i formati di ogni libro con l'import precedente: un formato diventato Online o Bloccato è una novità; il primo import di un account non genera novità (descrive il passato).
- `applyBookChanges` (`src/server/kdp-automation.ts`): per un formato online crea l'attività "Online: <titolo> (formati)" con gli ASIN nelle note, nella corsia **Reale** dell'account, settimana corrente; completa le card collegate (confermate, non archiviate) e le sposta in fondo alla prima lista della board il cui nome inizia per Done, Fatto, Completate, Pubblicati, Online o Uscite. Per un formato bloccato porta le card collegate a P0. Ogni modifica è nello storico attività e si annulla.

## Icona dell'app

- Sorgente unica (`RDL Self Publishing`): `src/app/icon.png` (512), `src/app/apple-icon.png` (180, opaca), `src/app/favicon.ico` (16/32/48), `public/icons/icon-192.png` e `icon-512.png` per il manifest (`src/app/manifest.ts`), `src/components/brand-icon.png` per il logo nell'header e nel login (`BrandMark`).
