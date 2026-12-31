import crash from "../../data/crash.json";
import evalResults from "../../data/eval.json";

/**
 * The figures the site shows, read from the two result files when the site is built. Rerun
 * `npm run eval` and `npm run crash`, then build again, and the pages follow.
 */
export const EVAL = evalResults;
/** The summary fields of one eval set (main or held-out), without the per-file details. */
export type EvalSet = Pick<typeof evalResults.main, "seed" | "variants" | "columns" | "columnsWithNoHistory" | "rows" | "changes">;
export const CRASH = crash;

const n = (value: number) => value.toLocaleString("en-US");
export { n as fmt };

export const HEADLINE = {
  badCaught: `${n(EVAL.main.rows.caught)} of ${n(EVAL.main.rows.plantedBad)}`,
  goodWronglyHeld: n(EVAL.main.rows.wronglyHeld),
  riskyStopped: `${n(EVAL.main.changes.riskyStopped)} of ${n(EVAL.main.changes.riskyPlanted)}`,
  safeThrough: `${n(EVAL.main.changes.safeLetThrough)} of ${n(EVAL.main.changes.safePlanted)}`,
  columnsRight: `${n(EVAL.main.columns.correct)} of ${n(EVAL.main.columns.columns)}`,
  columnsWrong: n(EVAL.main.columns.wrong),
  columnsToPerson: n(EVAL.main.columns.toPerson),
  imports: n(CRASH.imports),
  kills: n(CRASH.processesKilled),
  rowsLost: n(CRASH.rowsLost),
  rowsDoubled: n(CRASH.rowsDoubled),
  balancesDifferent: n(CRASH.balancesDifferent),
  staleRefused: `${n(CRASH.staleWorkers.writesRefused)} of ${n(CRASH.staleWorkers.overtaken)}`,
  variants: n(EVAL.main.variants),
};

/** The limits that go next to every figure. */
export const LIMITS = [
  "All files are synthetic and come from one generator written for this demo. The held-out set uses a different seed and different header names, but the same author, so it is not an independent test.",
  `The crash test runs on a local single-node replica set (${CRASH.database.split(",")[0]}) with the transaction time limit lowered to ${CRASH.settings.transactionLifetimeLimitSeconds} seconds. Nothing here has run against a hosted cluster or real lender data.`,
];
