# Row Call

A lender sends a messy account file. Row Call loads it so that every row is accounted for, even when the file's format changes or the import dies halfway.

**[Live site](https://rowcall.sudeepgowda.tech)** · **[The desk](https://rowcall.sudeepgowda.tech/desk)** · **[Proof](https://rowcall.sudeepgowda.tech/proof)** · **[How it works](https://rowcall.sudeepgowda.tech/how-it-works)**

Before a collections platform can work on a lender's accounts, the lender's data has to get in. Every lender writes its files differently and changes them without saying so, imports die halfway, and a balance that is wrong by one digit becomes a wrong call to a real person. Row Call takes that file and either accounts for every row and every fils, or says exactly what is missing.

<!-- video -->

> Unofficial demo by Sudeep B D. Not affiliated with ClearGrid.
>
> It is built around what ClearGrid's public job post for a data backend engineer describes: bringing in new lenders' data, absorbing format changes, resuming interrupted runs, and reconciling the result. It uses none of ClearGrid's data, code or design.
>
> All data is synthetic: Lender Alder, Lender Birch and Lender Cedar are made up, phones use +971 50 000 xxxx and national IDs start with 000.

## What it does

| | |
|---|---|
| **Reads the file** | CSV (delimiter, BOM, UTF-8 or Windows-1256 detected), Excel (title rows above the header, a totals row at the bottom, date cells) and a paged JSON API that answers 429 and 500 on purpose. The header row is found by content. Size (4 MB) and rows (50,000) are checked before parsing. |
| **Matches the columns** | Every column is scored against every canonical field from its header (English and Arabic synonyms) and from its values (phone, date, amount, ID shapes). A clear winner is matched automatically; an unclear one waits for a person with the top candidates and three masked samples. A confirmed match is saved as a new format version, never edited in place. |
| **Notices change** | Each file is compared with the lender's last accepted format. Reordered, renamed (values still match), added columns and a new delimiter are safe: recorded, loading carries on. A missing required column, amounts about 100× off (AED against fils), day and month swapped, payment sign flipped, rows down by more than half, or an outstanding total that moved far beyond payments and charges stop the run before anything loads, with old against new examples and accept, convert or reject. |
| **Checks each row** | Holds back a row, with a plain reason and the raw cell, for a missing reference, a reference repeated with different values, unreadable amounts or dates, phones destroyed by Excel (`9.71501E+11`), opening + charges − payments ≠ outstanding, negative balances and impossible dates. Repairs and records spaces, thousands separators, `AED` prefixes, Arabic-Indic digits, dropped leading zeros and bracketed negatives. A person can fix a held row and send only that row through again. |
| **Loads so a crash cannot hurt** | Raw rows are staged by `(fileId, rowNumber)`, then loaded in fixed-size batches. Each batch is one MongoDB transaction: account upserts, one outcome per row and the moved checkpoint. A lease with a fencing token stops a slow old worker from writing after a takeover. The same file sent twice changes nothing; an unchanged row is not rewritten. Every account change keeps before, after and the run that made it. |
| **Reconciles** | A run closes only if rows in file = added + updated + unchanged + held back + exact duplicates, and the file's own total = loaded + held back (+ duplicates − people's corrections) to the last fils. Both sides come from MongoDB aggregations, not the loader's running counts. Otherwise it ends as "does not add up" with the exact difference. |
| **Health** | Per lender: last file, late or on time against its usual hour, share held back, format changes noticed, rows per second, time spent waiting for a person. |
| **Privacy** | Names, phones and national IDs are masked in every response. Raw rows are never logged. Each visitor gets a private workspace (random httpOnly cookie, `workspaceId` on every document and query) that a TTL index removes after 24 hours. Per-IP rate limits live in MongoDB. Every input is validated with zod. |

## How it works

```mermaid
flowchart LR
  F["Lender file<br/>CSV · Excel · paged API"] --> R["read<br/>size check, encoding,<br/>header by content"]
  R --> M["match<br/>header + value scores"]
  M -->|unclear column| P1(["waits for a person"])
  P1 --> M
  M --> D["drift<br/>compare with last<br/>accepted format"]
  D -->|risky change| P2(["stopped: accept,<br/>convert or reject"])
  P2 -->|accept / convert| S
  D -->|safe or none| S["stage raw rows<br/>by fileId + rowNumber"]
  S --> B
  subgraph B["advance: as many batches as fit the time budget"]
    direction TB
    L["take lease<br/>fence + 1"] --> T["one transaction per batch:<br/>account upserts + row outcomes<br/>+ checkpoint (filtered on run,<br/>fence and expected batch)"]
    T --> T
  end
  B -->|worker dies| X(["lease runs out,<br/>next call takes over<br/>at the checkpoint"])
  X --> B
  B --> C["reconcile<br/>rows and money by<br/>MongoDB aggregation"]
  C -->|both hold| OK(["closed"])
  C -->|difference| NO(["does not add up,<br/>with the exact amount"])
  NO -->|person fixes a held row| C
```

| Module | What it does |
|---|---|
| [`src/engine/read/`](src/engine/read) | CSV, Excel (with a zip-bomb check in `zip.ts`), JSON pages, and the paged API puller with backoff, `Retry-After` and resume. |
| [`src/engine/match/`](src/engine/match) | Header normalisation and synonyms, value profiling, and the scoring that decides auto, person or aside. |
| [`src/engine/drift.ts`](src/engine/drift.ts) | Sorts every difference from the last accepted format into safe or risky, with the sentence and examples. |
| [`src/engine/rows.ts`](src/engine/rows.ts), [`src/engine/values/`](src/engine/values) | Row checks, repairs, duplicates; money as integer fils, dates, phones, IDs. |
| [`src/engine/load.ts`](src/engine/load.ts) | Staging, leases, fencing, batch transactions, takeover, and fixing a single held row. |
| [`src/engine/reconcile.ts`](src/engine/reconcile.ts) | The row and money checks as aggregations over the stored outcomes. |
| [`src/engine/runs.ts`](src/engine/runs.ts), [`analyze.ts`](src/engine/analyze.ts) | Intake (hash, limits, read, match, drift) and the decisions a person makes. |
| [`src/engine/health.ts`](src/engine/health.ts) | Per-lender health from aggregations. |
| [`src/db/`](src/db) | Collections, indexes (including the TTL ones), workspaces, rate limits. |
| [`src/server/`](src/server), [`src/app/api/`](src/app/api) | Thin routes: zod input, workspace cookie, masking on the way out, clean 4xx errors. |

`src/engine/` has no Next.js or HTTP imports. The API routes only validate input and call it.

## Results

Copied from [`data/eval.json`](data/eval.json) and [`data/crash.json`](data/crash.json). The site reads the same files at build time.

**Eval** (`npm run eval`, 5.4 s): 63 file variants per set, scored against the generator's answer key.

| | Main set (seed 20260101) | Held-out set (seed 77001) |
|---|---|---|
| Columns matched right / wrong / sent to a person | 752 / 0 / 5 of 757 | 752 / 0 / 6 of 758 |
| Same, with no earlier format to compare against | 776 / 1 / 16 of 793 | 783 / 0 / 11 of 794 |
| Planted bad rows held back | 773 of 773 (0 missed) | 762 of 762 (0 missed) |
| Good rows wrongly held back | 0 of 12,838 | 0 of 15,811 |
| Exact duplicates counted | 85 of 85 | 85 of 85 |
| Harmless faults repaired and loaded | 493 of 493 | 497 of 497 |
| Risky changes stopped (for the right reason) | 18 of 18 (18) | 18 of 18 (18) |
| Safe changes let through / recorded | 45 of 45 / 40 of 40 | 45 of 45 / 40 of 40 |

The one miss: with no earlier format, the main set matched 1 column wrong.

**Crash test** (`npm run crash`, 279.7 s): 120 imports with 58,175 rows, each loaded once without interruption and once by worker processes killed with SIGKILL (or paused and overtaken) at chosen points, then resumed and compared document by document.

| | |
|---|---|
| Worker processes killed | 107 |
| Stale workers overtaken / writes refused | 26 / 26 |
| Rows lost | 0 |
| Rows doubled | 0 |
| Balances different | 0 |
| Imports with any difference | 0 |

Kill points: during staging, between staging and the first batch, inside a batch's transaction, right after a commit, before the lease is handed back, at a random moment, twice in one import, and stale workers that wake up before committing or inside a transaction. Database: MongoDB 8.3.16, in-memory single-node replica set (mongodb-memory-server), wiredTiger, real transactions; lease 300 ms, transaction time limit 2 s, seed 515.

### Honest limits

- Nothing here has run on real lender data. Every file is synthetic and comes from one generator written for this demo. The held-out set uses a different seed and header names only it uses, but the same author, so it is not an independent test.
- The crash test runs on a local single-node replica set, not a hosted cluster.
- MongoDB aborts an orphaned transaction after 60 seconds by default (`transactionLifetimeLimitSeconds`). A resume straight after a worker is killed mid-write can wait that long for the old transaction's locks. The crash test lowers the limit to 2 seconds.
- One file per lender loads at a time; a second file for the same lender waits until the first is finished.
- The live site runs on MongoDB's free shared cluster, which takes roughly 150 to 330 written records a second. A row writes about four, so the big sample is about 400 rows in batches of 30 (`src/samples/pacing.ts`). Larger files are tested on a local replica set only.

## How to run

Needs Node 22.18 or later. No database to install: without `MONGODB_URI`, the dev script starts an in-memory replica set (transactions need one).

```bash
npm install
npm run dev              # http://localhost:3000, with a local in-memory MongoDB
npm run build && npm run dev -- start   # the production build, same local database

npm run typecheck
npm test                 # vitest, against mongodb-memory-server
npm run gen              # write the synthetic files and answer keys to data/samples/
npm run eval             # writes data/eval.json
npm run crash            # writes data/crash.json (a few minutes)
```

To use your own database, copy `.env.example` to `.env.local` and set `MONGODB_URI` to a replica set.

## API

All routes are scoped to the visitor's workspace cookie. Ids are validated; another workspace's ids answer 404.

| Method and path | What it does |
|---|---|
| `GET /api/lenders` | The three lenders with their health, and when the workspace expires. |
| `GET /api/samples` | The prepared synthetic files. |
| `POST /api/lenders/:lender/samples` | Send a prepared file: `{ "sample": "big-file" }`. |
| `POST /api/lenders/:lender/files` | Upload a file (multipart `file`, or raw body with `?name=`). |
| `POST /api/lenders/:lender/pulls` | Start pulling from the lender's mock paged API. |
| `POST /api/pulls/:pullId/advance` | Pull more pages within `budgetMs`; returns each page request and its status. |
| `GET /api/mock-lender/:lender/accounts?page=` | The mock lender API itself (fails with 429 and 500 on purpose). |
| `GET /api/runs`, `GET /api/runs/:runId` | Runs, newest first; one run with its counts, columns, changes, lease and reconciliation. |
| `POST /api/runs/:runId/advance` | Load as many batches as fit `budgetMs`. `{ "pullPlug": true }` aborts the first batch and walks away, like a crashed worker. 409 with `Retry-After` while another worker holds the lease. |
| `POST /api/runs/:runId/columns` | Settle unclear columns: `{ "columns": [{ "position": 10, "field": "daysPastDue" }] }`. |
| `POST /api/runs/:runId/decision` | `{ "action": "accept" \| "convert" \| "reject" }` for a run stopped by a risky change. |
| `GET /api/runs/:runId/rows?outcome=held` | Outcomes in file order, with reasons and masked raw cells. |
| `POST /api/runs/:runId/rows/:rowNumber/fix` | Fix a held row and send only that row again: `{ "values": { "dueDate": "21/06/2026" } }`. |
| `GET /api/lenders/:lender/formats` | Every format version, newest first. |
| `GET /api/lenders/:lender/accounts?ref=` | Loaded accounts (masked); with `ref`, one account and every change to it. |

## Layout

```
src/engine/    parse, match, drift, validate, load, reconcile (no Next or HTTP imports)
src/db/        collections, indexes, workspaces, rate limits
src/server/    request handling, masking of responses
src/samples/   synthetic lenders, the seeded generator, the mock lender API, desk pacing
src/app/api/   thin route handlers
src/app/       pages: /, /desk, /how-it-works, /proof
src/site/      page components: the desk, the 3D stand, the shell
scripts/       dev, gen, eval, crash
test/          vitest suites
data/          eval.json and crash.json
```

## Roadmap

How this would grow inside a collections platform:

- **New lenders without new code:** settle a lender's columns once on the desk, then let its files flow in by schedule from SFTP or its API, through the same intake.
- **A gate before outreach:** only accounts from a closed run (every row and every fils accounted for) become available to contact, so nobody is called about a wrong balance.
- **Alerts:** tell the operations team when a lender's file is late, stopped by a risky change, or holding back more rows than usual.
- **Reporting:** write closed runs to a Postgres or BigQuery sink.

## Built by

Sudeep B D, software engineer in Bengaluru. At Elocity Technologies I build the payment, webhook, reconciliation and refund paths of a multi-tenant EV charging platform (TypeScript, Postgres, Kafka). [sudeepgowda.tech](https://www.sudeepgowda.tech) · [LinkedIn](https://www.linkedin.com/in/sudeepgowda)

## Licence

MIT, copyright Sudeep B D. See [LICENSE](LICENSE).
