import { Pipeline } from "@/site/how/Pipeline.tsx";
import { pageMeta } from "@/site/meta.ts";
import { Mosaic } from "@/site/Mosaic.tsx";
import { Hinge } from "@/site/shell/Hinge.tsx";
import { PageLink } from "@/site/shell/PageChange.tsx";
import "@/site/proof/proof.css";
import "@/site/how/how.css";

export const metadata = pageMeta({
  title: "How it works",
  path: "/how-it-works",
  description:
    "How Row Call reads a lender file, matches its columns, notices format changes, checks each row, loads in crash-safe batches and reconciles rows and money.",
});

const STEPS = [
  {
    title: "Read the file",
    where: "src/engine/read/",
    body: "Sizes are checked before anything is parsed: 4 MB and 50,000 rows at most. A CSV's delimiter, byte order mark and encoding (UTF-8 or Windows-1256) are detected. An Excel sheet may have title rows above the header and a totals row at the bottom; the header is found by what it contains, not by its position. A paged API is pulled page by page, retrying 429 and 500 answers with backoff, waiting as long as Retry-After asks, and resuming from the last good page.",
  },
  {
    title: "Match the columns",
    where: "src/engine/match/",
    body: "Each column is scored against every field from its header (a short list of English and Arabic names) and from its values: does it look like a phone, a date, an amount, an ID? A clear winner is matched by itself. An unclear one waits for a person, who sees the best guesses and three masked sample values. An answer is saved as a new format version for the lender; versions are never edited.",
  },
  {
    title: "Notice change",
    where: "src/engine/drift.ts",
    body: "Each file is compared with the lender's last accepted format. Reordered columns, a renamed header whose values match the old column, a new extra column and a different delimiter are safe: loading carries on and the change is recorded. A missing required column, amounts about 100 times off, day and month swapped, payments with the sign flipped, fewer than half the rows, or an outstanding total that moved far beyond payments and charges stop the file before anything is loaded.",
  },
  {
    title: "Check each row",
    where: "src/engine/rows.ts and src/engine/values/",
    body: "A row is held back, with a plain reason and the raw cell, when its account reference is missing, the same reference appears twice with different values, an amount or date cannot be read, Excel has destroyed a phone number, opening plus charges minus payments is not the outstanding balance, a balance is negative, or a date is impossible. Spaces, thousands separators, “AED” prefixes, Arabic-Indic digits, a dropped leading zero and brackets for negatives are repaired and recorded. Money is integer fils throughout.",
  },
  {
    title: "Load so a crash cannot hurt",
    where: "src/engine/load.ts",
    body: "Raw rows are staged first, keyed by file and row number. Then fixed-size batches are loaded, each in one MongoDB transaction that writes the accounts, one outcome per row and the moved checkpoint together. A worker holds a lease with a fencing token; the checkpoint only moves if run, token and expected batch all match, so a slow old worker that wakes up later cannot write. Each call works for a time budget and returns, so it fits a serverless function, and anyone may call again. A file sent twice is recognised by its hash, and an unchanged row is not rewritten. Every change to an account keeps its before and after values and the run that made it.",
  },
  {
    title: "Reconcile",
    where: "src/engine/reconcile.ts",
    body: "A run closes only if both checks hold. Rows: rows in the file equal added, updated, unchanged, held back and exact duplicates. Money: the file's own total (its totals row, the API's stated total, or the raw cells added up) equals what was loaded plus what was held back, to the last fils, less any change a person made while fixing a row. Both sums are MongoDB aggregations over the stored outcomes, independent of the loader's own counts. Otherwise the run ends as “does not add up”, with the exact difference.",
  },
  {
    title: "Keep it private",
    where: "src/db/ and src/server/",
    body: "Names, phones and national IDs are masked in every response. Raw rows are never logged. Each visitor gets a private workspace from a random httpOnly cookie, every document and query carries its id, and a TTL index removes it all after 24 hours. Uploads and calls are rate-limited per address in MongoDB, and every input is checked with zod.",
  },
];

export default function HowPage() {
  return (
    <>
      <Mosaic seed={41} />
      <div className="how">
        <header className="proof-intro card">
          <Hinge as="h1" text="How it works" />
          <p>
            Row Call is one flow, written in TypeScript on Node with the official MongoDB driver. The engine in <code className="mono">src/engine/</code> knows nothing about HTTP or
            Next.js; the API routes only check input and call it.
          </p>
        </header>
        <section className="proof-section card" aria-labelledby="diagram-h">
          <Hinge as="h2" id="diagram-h" text="One file, start to finish" />
          <p>The diagram runs on its own. Every few files it pulls the plug in the middle of a batch.</p>
          <Pipeline />
        </section>
        <ol className="how-steps">
          {STEPS.map((s) => (
            <li key={s.title} className="card how-step">
              <h2>{s.title}</h2>
              <p className="how-where mono">{s.where}</p>
              <p>{s.body}</p>
            </li>
          ))}
        </ol>
        <section className="proof-section card" aria-labelledby="try-h">
          <Hinge as="h2" id="try-h" text="See it on a real run" />
          <p>The desk does all of this on synthetic files, in your own workspace.</p>
          <PageLink href="/desk" className="btn btn-primary btn-big">
            Open the desk
          </PageLink>
        </section>
      </div>
    </>
  );
}
