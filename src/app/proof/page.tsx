import { pageMeta } from "@/site/meta.ts";
import { Mosaic } from "@/site/Mosaic.tsx";
import { CrashStrip } from "@/site/proof/CrashStrip.tsx";
import { CRASH, EVAL, fmt, LIMITS, type EvalSet } from "@/site/results.ts";
import { Hinge } from "@/site/shell/Hinge.tsx";
import "@/site/proof/proof.css";

export const metadata = pageMeta({
  title: "Proof",
  path: "/proof",
  description: `Eval of ${EVAL.main.variants} synthetic file variants plus a held-out set, and a crash test of ${CRASH.imports} imports killed midway, with the commands to rerun both.`,
});

const PLAN_TEXT: Record<string, string> = {
  "during-staging": "Killed while raw rows were being staged",
  "after-staging": "Killed between staging and the first batch",
  "mid-batch": "Killed inside a batch's transaction",
  "after-commit": "Killed right after a batch committed",
  "before-release": "Killed before handing back the lease",
  "random-time": "Killed at a random moment",
  "stale-worker-before-commit": "Paused, overtaken, then woke up before committing",
  "stale-worker-inside-transaction": "Paused inside a transaction, overtaken, then woke up",
  "two-crashes": "Killed twice in one import",
};

type Set = EvalSet;

function EvalTable() {
  const sets: Array<[string, Set]> = [
    ["Main set", EVAL.main],
    ["Held-out set", EVAL.heldOut],
  ];
  const rows: Array<[string, (s: Set) => string]> = [
    ["File variants", (s) => fmt(s.variants)],
    ["Seed", (s) => String(s.seed)],
    ["Columns matched right", (s) => `${fmt(s.columns.correct)} of ${fmt(s.columns.columns)}`],
    ["Columns matched wrong", (s) => fmt(s.columns.wrong)],
    ["Columns sent to a person", (s) => fmt(s.columns.toPerson)],
    ["Without an earlier format: right / wrong / to a person", (s) => `${fmt(s.columnsWithNoHistory.correct)} / ${fmt(s.columnsWithNoHistory.wrong)} / ${fmt(s.columnsWithNoHistory.toPerson)} of ${fmt(s.columnsWithNoHistory.columns)}`],
    ["Planted bad rows held back", (s) => `${fmt(s.rows.caught)} of ${fmt(s.rows.plantedBad)}`],
    ["Planted bad rows missed", (s) => fmt(s.rows.missed)],
    ["Good rows wrongly held back", (s) => `${fmt(s.rows.wronglyHeld)} of ${fmt(s.rows.goodRows)}`],
    ["Exact duplicates counted", (s) => `${fmt(s.rows.duplicatesCounted)} of ${fmt(s.rows.duplicatesPlanted)}`],
    ["Harmless faults repaired and loaded", (s) => `${fmt(s.rows.repairsLoaded)} of ${fmt(s.rows.repairsPlanted)}`],
    ["Risky changes stopped", (s) => `${fmt(s.changes.riskyStopped)} of ${fmt(s.changes.riskyPlanted)}`],
    ["…for the right reason", (s) => `${fmt(s.changes.riskyStoppedForTheRightReason)} of ${fmt(s.changes.riskyPlanted)}`],
    ["Safe changes let through", (s) => `${fmt(s.changes.safeLetThrough)} of ${fmt(s.changes.safePlanted)}`],
    ["Safe changes wrongly stopped", (s) => fmt(s.changes.safeWronglyStopped)],
    ["Safe changes recorded", (s) => `${fmt(s.changes.safeChangesRecorded)} of ${fmt(s.changes.safeChangesExpected)}`],
  ];
  return (
    <div className="table-scroll" data-lenis-prevent>
      <table className="proof-table">
        <caption className="sr-only">Eval results for the main and held-out sets</caption>
        <thead>
          <tr>
            <th scope="col">What was checked</th>
            {sets.map(([name]) => (
              <th scope="col" key={name}>
                {name}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map(([label, get]) => (
            <tr key={label}>
              <th scope="row">{label}</th>
              {sets.map(([name, s]) => (
                <td key={name} className="num">
                  {get(s)}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export default function ProofPage() {
  const misses = [...EVAL.main.misses, ...EVAL.heldOut.misses] as unknown[];
  const imports = CRASH.results.map((r) => ({
    plan: r.plan,
    rows: r.rows,
    kills: r.kills,
    same: r.rowsLost === 0 && r.rowsDoubled === 0 && r.balancesDifferent === 0 && r.otherDifferences.length === 0,
  }));
  const plans = Object.entries(CRASH.byPlan) as Array<[string, { imports: number; kills: number }]>;
  return (
    <>
      <Mosaic seed={23} />
      <div className="proof">
        <header className="proof-intro card">
          <Hinge as="h1" text="Proof" />
          <p>
            Every number on this site comes from two scripts in the repository. They write <code className="mono">data/eval.json</code> and{" "}
            <code className="mono">data/crash.json</code>, and this page reads those files when the site is built. Nothing here is typed in by hand.
          </p>
          <pre className="commands" data-lenis-prevent>
            <code>{`npm install
npm run eval    # about ${Math.round(EVAL.seconds)} s here
npm run crash   # about ${Math.round(CRASH.seconds / 60)} minutes here`}</code>
          </pre>
        </header>

        <section className="proof-section card" aria-labelledby="eval-h">
          <Hinge as="h2" id="eval-h" text="Does it read messy files right?" />
          <p>
            A seeded generator writes {fmt(EVAL.main.variants)} variants of three lenders&apos; files (renamed and reordered columns, Arabic headers, other delimiters, title rows, amounts in
            fils, day and month swapped, and more) and plants faults it records in an answer key. The eval scores the engine against that key.
          </p>
          <p className="fine">{EVAL.about}</p>
          <EvalTable />
          <h3 className="proof-h3">Misses</h3>
          {misses.length === 0 ? (
            <p>
              No planted fault was missed in either set. The one weak spot is matching columns with no earlier format to lean on: in the main set {fmt(EVAL.main.columnsWithNoHistory.wrong)}{" "}
              {EVAL.main.columnsWithNoHistory.wrong === 1 ? "column was" : "columns were"} matched wrong and {fmt(EVAL.main.columnsWithNoHistory.toPerson)} sent to a person out of{" "}
              {fmt(EVAL.main.columnsWithNoHistory.columns)}; in the held-out set, {fmt(EVAL.heldOut.columnsWithNoHistory.wrong)} wrong and {fmt(EVAL.heldOut.columnsWithNoHistory.toPerson)}{" "}
              sent to a person.
            </p>
          ) : (
            <ul>
              {misses.map((m, i) => (
                <li key={i} className="mono">
                  {JSON.stringify(m)}
                </li>
              ))}
            </ul>
          )}
        </section>

        <section className="proof-section card" aria-labelledby="crash-h">
          <Hinge as="h2" id="crash-h" text="Does a crash lose or double anything?" />
          <p>{CRASH.about}</p>
          <CrashStrip imports={imports} />
          <ul className="crash-totals">
            <li>
              <span className="num big">{fmt(CRASH.rowsLost)}</span> rows lost
            </li>
            <li>
              <span className="num big">{fmt(CRASH.rowsDoubled)}</span> rows doubled
            </li>
            <li>
              <span className="num big">{fmt(CRASH.balancesDifferent)}</span> balances different
            </li>
            <li>
              <span className="num big">
                {fmt(CRASH.staleWorkers.writesRefused)} of {fmt(CRASH.staleWorkers.overtaken)}
              </span>{" "}
              stale workers&apos; writes refused
            </li>
          </ul>
          <p>
            {fmt(CRASH.imports)} imports, {fmt(CRASH.rowsInTargetFiles)} rows, {fmt(CRASH.processesKilled)} worker processes killed with SIGKILL.{" "}
            {CRASH.importsWithNoKill.length > 0
              ? `${CRASH.importsWithNoKill.length === 1 ? "One import" : `${CRASH.importsWithNoKill.length} imports`} finished before ${CRASH.importsWithNoKill.length === 1 ? "its" : "their"} kill timer fired, so ran without a kill; the script records that.`
              : ""}
          </p>
          <div className="table-scroll" data-lenis-prevent>
            <table className="proof-table">
              <caption className="sr-only">Crash test imports by where the worker was stopped</caption>
              <thead>
                <tr>
                  <th scope="col">Where the worker was stopped</th>
                  <th scope="col">Imports</th>
                  <th scope="col">Kills</th>
                </tr>
              </thead>
              <tbody>
                {plans.map(([plan, v]) => (
                  <tr key={plan}>
                    <th scope="row">{PLAN_TEXT[plan] ?? plan}</th>
                    <td className="num">{fmt(v.imports)}</td>
                    <td className="num">{fmt(v.kills)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="fine">
            {CRASH.database}. Lease {fmt(CRASH.settings.leaseMs)} ms, transaction time limit {fmt(CRASH.settings.transactionLifetimeLimitSeconds)} s, seed {CRASH.settings.seed}.
          </p>
        </section>

        <section className="proof-section card" aria-labelledby="limits-h">
          <Hinge as="h2" id="limits-h" text="What this does not show" />
          <ul>
            {LIMITS.map((l) => (
              <li key={l}>{l}</li>
            ))}
            <li>
              MongoDB aborts an orphaned transaction after 60 seconds by default. The crash test lowers that to {fmt(CRASH.settings.transactionLifetimeLimitSeconds)} seconds; with the default,
              a resume straight after a worker is killed mid-write can wait up to a minute.
            </li>
            <li>One file per lender loads at a time; a second file for the same lender waits until the first is finished.</li>
          </ul>
        </section>
      </div>
    </>
  );
}
