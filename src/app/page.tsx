import { StandStage } from "@/site/home/StandStage.tsx";
import { pageMeta } from "@/site/meta.ts";
import { Mosaic } from "@/site/Mosaic.tsx";
import { CRASH, EVAL, fmt, HEADLINE, LIMITS } from "@/site/results.ts";
import { Hinge } from "@/site/shell/Hinge.tsx";
import { PageLink } from "@/site/shell/PageChange.tsx";
import "@/site/home/home.css";

export const metadata = pageMeta({
  title: "Row Call · Every row answers",
  absoluteTitle: true,
  path: "/",
  description:
    "Row Call loads a lender's messy account file so every row is accounted for, even when the file's format changes or the import dies halfway.",
});

const CHAPTERS = [
  {
    title: "The file arrives.",
    body: "A lender sends a file of a few thousand accounts. Every seat is one row. Row Call finds the header by its content, matches each column, and stages the raw rows before anything is loaded.",
  },
  {
    title: "A column is renamed, and the crowd copes.",
    body: "“Balance Due” now arrives as “Outstanding AED”. Its values still look like the old column's, so the match holds, the change is recorded, and loading carries on. A risky change, such as amounts sent in fils, stops the run instead.",
  },
  {
    title: "The plug is pulled, and the wave freezes.",
    body: "The worker dies halfway through a batch. That batch was one MongoDB transaction with the checkpoint, so it rolls back whole: no account writes, no row outcomes, and the checkpoint stays where it was.",
  },
  {
    title: "It picks up from the same seat.",
    body: "When the dead worker's lease runs out, the next call takes over with a new fencing token and starts at the checkpoint. If the old worker wakes up later, its writes are refused.",
  },
  {
    title: "The last card turns, and the totals agree.",
    body: "Rows in the file equal added, updated, unchanged, held back and duplicates. The file's own total equals what was loaded plus what was held back, to the fils. Both are checked by aggregations, not by the loader's own counts.",
  },
];

const DOES = [
  { what: "Reads the file", how: "CSV in any delimiter, UTF-8 or Windows-1256, Excel with title rows and a totals row, and a paged JSON API that answers 429 and 500." },
  { what: "Matches the columns", how: "By header (English and Arabic) and by what the values look like. An unclear column waits for a person, with three masked samples." },
  { what: "Notices change", how: "Renamed, reordered or added columns carry on and are recorded. Amounts 100 times off, swapped dates or flipped payments stop before loading." },
  { what: "Checks each row", how: "Holds back a row with a plain reason and the raw cell, and repairs harmless things such as “AED” prefixes, Arabic-Indic digits and brackets." },
  { what: "Loads so a crash cannot hurt", how: "Batches in one transaction with the checkpoint, behind a lease with a fencing token. The same file sent twice changes nothing." },
  { what: "Reconciles", how: "A run closes only if every row and every fils is accounted for; otherwise it says exactly how far off it is." },
];

export default function Home() {
  const m = EVAL.main;
  return (
    <>
      <Mosaic seed={11} />
      <StandStage chapters={CHAPTERS} />

      <section className="home-section" aria-labelledby="does-h">
        <div className="section-head card">
          <Hinge as="h2" id="does-h" text="What it does" />
          <p>One flow, from a lender&apos;s file to accounts that add up. Everything below runs on the desk with synthetic files.</p>
        </div>
        <ul className="does">
          {DOES.map((d) => (
            <li key={d.what} className="card does-card">
              <h3>{d.what}</h3>
              <p>{d.how}</p>
            </li>
          ))}
        </ul>
      </section>

      <section className="home-section" aria-labelledby="numbers-h">
        <div className="section-head card">
          <Hinge as="h2" id="numbers-h" text="What the scripts say" />
          <p>
            Read from <code className="mono">data/eval.json</code> and <code className="mono">data/crash.json</code> when this site was built. Anyone can rerun them with{" "}
            <code className="mono">npm run eval</code> and <code className="mono">npm run crash</code>.
          </p>
        </div>
        <ul className="figures">
          <li className="card figure">
            <span className="figure-n num">{HEADLINE.badCaught}</span>
            <span>planted bad rows held back, across {HEADLINE.variants} file variants, with {HEADLINE.goodWronglyHeld} good rows wrongly held</span>
          </li>
          <li className="card figure">
            <span className="figure-n num">{HEADLINE.riskyStopped}</span>
            <span>risky changes stopped before loading, and {HEADLINE.safeThrough} safe changes let through</span>
          </li>
          <li className="card figure">
            <span className="figure-n num">{HEADLINE.columnsRight}</span>
            <span>
              columns matched right, {HEADLINE.columnsWrong} wrong, {HEADLINE.columnsToPerson} sent to a person (with an earlier format to compare against; {fmt(m.columnsWithNoHistory.wrong)}{" "}
              wrong without one)
            </span>
          </li>
          <li className="card figure">
            <span className="figure-n num">{HEADLINE.rowsLost} lost</span>
            <span>
              rows across {HEADLINE.imports} imports with {HEADLINE.kills} worker processes killed mid-run; {HEADLINE.rowsDoubled} rows doubled, {HEADLINE.balancesDifferent} balances different,{" "}
              {HEADLINE.staleRefused} stale workers&apos; writes refused
            </span>
          </li>
        </ul>
        <div className="limits card">
          <h3>Honest limits</h3>
          <ul>
            {LIMITS.map((l) => (
              <li key={l}>{l}</li>
            ))}
          </ul>
          <p>
            <PageLink href="/proof">All the numbers, the misses and the commands</PageLink>
            <span className="fine"> · crash test took {fmt(Math.round(CRASH.seconds))} s, eval {EVAL.seconds} s on the author&apos;s laptop</span>
          </p>
        </div>
      </section>

      <section className="home-section home-cta" aria-labelledby="cta-h">
        <div className="card cta-card">
          <Hinge as="h2" id="cta-h" text="Pull the plug yourself" />
          <p>The desk loads a four-thousand-row file in small batches. Press one button to start, another to kill the worker halfway, and a third to pick up where it stopped.</p>
          <PageLink href="/desk" className="btn btn-primary btn-big">
            Open the desk
          </PageLink>
        </div>
      </section>
    </>
  );
}
