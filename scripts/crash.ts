/**
 * Kills real loader processes at chosen and random points, resumes them, and compares the result document by
 * document with the same file loaded without interruption. Runs against a real (in-memory) MongoDB replica set.
 * Writes data/crash.json. Rerun with: npm run crash  (or: npm run crash -- --runs 40)
 */
import { fork, type ChildProcess } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { MongoClient, type Db, type ObjectId } from "mongodb";
import { MongoMemoryReplSet } from "mongodb-memory-server";
import { collections } from "../src/db/collections.ts";
import { ensureIndexes } from "../src/db/indexes.ts";
import { createWorkspace } from "../src/db/workspace.ts";
import { advanceRun, type HookPoint } from "../src/engine/load.ts";
import { decideRun, intakeFile, settleColumns } from "../src/engine/runs.ts";
import type { Field } from "../src/engine/fields.ts";
import type { LenderSlug } from "../src/samples/accounts.ts";
import { Rng } from "../src/samples/random.ts";
import { generateBaseFile, generateVariantFile } from "../src/samples/generator.ts";

const args = process.argv.slice(2);
const RUNS = Number(args[args.indexOf("--runs") + 1] ?? 0) || 120;
const SEED = 515;
const LEASE_MS = 300;
/** Lowered from MongoDB's default of 60 s so a transaction left open by a killed worker is aborted quickly. */
const TXN_LIFETIME_S = 2;
const DB_NAME = "rowcall_crash";

type Plan =
  | "during-staging"
  | "after-staging"
  | "mid-batch"
  | "after-commit"
  | "before-release"
  | "random-time"
  | "stale-worker-before-commit"
  | "stale-worker-inside-transaction"
  | "two-crashes";

const PLANS: Plan[] = [
  "during-staging",
  "after-staging",
  "mid-batch",
  "after-commit",
  "before-release",
  "random-time",
  "stale-worker-before-commit",
  "stale-worker-inside-transaction",
  "two-crashes",
];

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

let uri = "";
let client: MongoClient;
let db: Db;

function spawnWorker(job: { workspaceId: string; runId: ObjectId; at: HookPoint | null; nth: number; action: "kill" | "pause" }): ChildProcess {
  return fork("scripts/crash-worker.ts", [JSON.stringify({ ...job, runId: job.runId.toHexString(), uri, dbName: DB_NAME, leaseMs: LEASE_MS })], {
    execArgv: ["--disable-warning=ExperimentalWarning"],
    stdio: ["ignore", "inherit", "inherit", "ipc"],
  });
}

function exited(child: ChildProcess): Promise<{ code: number | null; signal: NodeJS.Signals | null }> {
  if (child.exitCode !== null || child.signalCode !== null) return Promise.resolve({ code: child.exitCode, signal: child.signalCode });
  return new Promise((resolve) => child.once("exit", (code, signal) => resolve({ code, signal })));
}

function message(child: ChildProcess, type: string): Promise<Record<string, unknown>> {
  return new Promise((resolve) => {
    const on = (m: unknown) => {
      if ((m as { type?: string }).type === type) {
        child.off("message", on);
        resolve(m as Record<string, unknown>);
      }
    };
    child.on("message", on);
  });
}

async function finishInProcess(workspaceId: string, runId: ObjectId): Promise<void> {
  for (let i = 0; i < 10_000; i++) {
    const r = await advanceRun(client, db, { workspaceId, runId, workerId: "resumer", budgetMs: 60_000, leaseMs: LEASE_MS });
    if (r.done) return;
    await sleep(r.busy ? Math.max(20, r.busy.retryAfterMs + 10) : 0);
  }
  throw new Error("run never finished");
}

async function snapshot(workspaceId: string, runId: ObjectId) {
  const c = collections(db);
  const accounts = await c.accounts.find({ workspaceId }).sort({ accountRef: 1 }).toArray();
  const outcomes = await c.outcomes.find({ workspaceId, runId }).sort({ rowNumber: 1 }).toArray();
  const changes = await c.accountChanges.find({ workspaceId, runId }).toArray();
  const run = (await c.runs.findOne({ workspaceId, _id: runId }))!;
  const staged = await c.stagedRows.countDocuments({ workspaceId, fileId: run.fileId });
  return {
    accounts: new Map(
      accounts.map((a) => {
        const { _id, workspaceId: _w, lenderId: _l, lastRunId: _r, lastRunAt: _t, createdAt: _c, updatedAt: _u, expiresAt: _e, ...rest } = a;
        return [a.accountRef, JSON.stringify(rest)];
      }),
    ),
    outcomes,
    changes: changes.map((ch) => `${ch.accountRef}|${ch.rowNumber}|${ch.kind}|${JSON.stringify(ch.before)}|${JSON.stringify(ch.after)}`).sort(),
    run: JSON.stringify({ status: run.status, counts: run.counts, rows: run.reconcile?.rows, money: run.reconcile?.money, addsUp: run.reconcile?.addsUp }),
    staged,
    totalRows: run.totalRows,
  };
}

interface ImportResult {
  index: number;
  plan: Plan;
  lender: LenderSlug;
  rows: number;
  kills: number;
  staleWorkerRefused: boolean | null;
  rowsLost: number;
  rowsDoubled: number;
  balancesDifferent: number;
  otherDifferences: string[];
}

async function oneImport(index: number, rng: Rng): Promise<ImportResult> {
  const lender = (["alder", "birch", "cedar"] as LenderSlug[])[index % 3]!;
  const plan = PLANS[index % PLANS.length]!;
  const seed = SEED + index;
  const withHistory = rng.chance(0.5);
  const target = withHistory
    ? generateVariantFile({ lender, variant: "clean", seed })
    : generateBaseFile(lender, seed, plan === "during-staging" ? rng.int(1100, 2600) : rng.int(200, 900));
  const batchSize = rng.pick([20, 25, 40, 50]);
  const batches = Math.ceil(target.key.rows / batchSize);

  const load = async (crash: boolean) => {
    const ws = await createWorkspace(db);
    const base = { workspaceId: ws.id, expiresAt: ws.expiresAt, lenderSlug: lender };
    if (withHistory) {
      const first = await intakeFile(db, { ...base, fileName: "month1", bytes: generateBaseFile(lender, seed).bytes, batchSize: 100 });
      await finishInProcess(ws.id, first.run._id);
    }
    let { run } = await intakeFile(db, { ...base, fileName: "target", bytes: target.bytes, batchSize });
    // The crash test is about loading, so a column the engine asks about is answered from the answer key.
    if (run.status === "waiting_for_person") {
      const answers: Record<number, Field | null> = {};
      for (const col of run.columns) if (col.decision === "person") answers[col.position] = target.key.columns[col.position]?.field ?? null;
      run = await settleColumns(db, ws.id, run._id, answers);
    }
    if (run.status === "stopped") run = await decideRun(db, ws.id, run._id, "accept");
    if (run.status !== "ready") throw new Error(`import ${index}: target file is ${run.status}`);
    const t0 = Date.now();
    if (!crash) await finishInProcess(ws.id, run._id);
    return { workspaceId: ws.id, runId: run._id, ms: Date.now() - t0 };
  };

  const baseline = await load(false);
  const crashed = await load(true);
  let kills = 0;
  let staleWorkerRefused: boolean | null = null;
  const kill = async (at: HookPoint, nth: number) => {
    const child = spawnWorker({ workspaceId: crashed.workspaceId, runId: crashed.runId, at, nth, action: "kill" });
    const end = await exited(child);
    if (end.signal === "SIGKILL") kills += 1;
    await sleep(LEASE_MS + 30);
  };
  const pick = (max: number) => rng.int(1, Math.max(1, max));

  switch (plan) {
    case "during-staging":
      await kill("staging-chunk-written", 1);
      break;
    case "after-staging":
      await kill("staged", 1);
      break;
    case "mid-batch":
      await kill("batch-written", pick(batches));
      break;
    case "after-commit":
      await kill("batch-committed", pick(batches));
      break;
    case "before-release":
      await kill("before-release", 1);
      break;
    case "two-crashes":
      await kill("batch-written", pick(Math.ceil(batches / 2)));
      await kill("batch-committed", pick(Math.ceil(batches / 2)));
      break;
    case "random-time": {
      const child = spawnWorker({ workspaceId: crashed.workspaceId, runId: crashed.runId, at: null, nth: 0, action: "kill" });
      // At a random moment within the time an uninterrupted load took, counted from when the worker is connected.
      await message(child, "started");
      await sleep(rng.int(0, Math.max(20, Math.round(baseline.ms * 0.9))));
      child.kill("SIGKILL");
      const end = await exited(child);
      if (end.signal === "SIGKILL") kills += 1;
      await sleep(LEASE_MS + 30);
      break;
    }
    case "stale-worker-before-commit":
    case "stale-worker-inside-transaction": {
      const at: HookPoint = plan === "stale-worker-before-commit" ? "batch-start" : "batch-written";
      const child = spawnWorker({ workspaceId: crashed.workspaceId, runId: crashed.runId, at, nth: pick(Math.max(1, batches - 2)), action: "pause" });
      const paused = message(child, "paused");
      const finished = message(child, "finished");
      const outcome = await Promise.race([paused.then(() => "paused"), finished.then(() => "finished")]);
      if (outcome === "paused") {
        // The old worker is stuck. Its lease runs out, and a new worker takes over and commits one batch,
        // leaving the run still loading, so the old worker's write would land if fencing did not stop it.
        await sleep(LEASE_MS + 30);
        const takeover = await advanceRun(client, db, { workspaceId: crashed.workspaceId, runId: crashed.runId, workerId: "new", budgetMs: 1, leaseMs: 5_000 });
        if (takeover.busy) throw new Error(`import ${index}: takeover failed: ${takeover.busy.reason}`);
        // Now the old worker wakes up and tries to commit what it had.
        child.send("continue");
        const report = await finished;
        const after = (await collections(db).runs.findOne({ _id: crashed.runId }))!;
        staleWorkerRefused = report.refused === true && report.committedAfterWaking === 0 && after.checkpoint === takeover.checkpoint;
      }
      await exited(child);
      break;
    }
  }
  await finishInProcess(crashed.workspaceId, crashed.runId);

  const a = await snapshot(baseline.workspaceId, baseline.runId);
  const b = await snapshot(crashed.workspaceId, crashed.runId);
  const rowsB = new Set(b.outcomes.map((o) => o.rowNumber));
  const rowsLost = a.outcomes.filter((o) => !rowsB.has(o.rowNumber)).length + Math.max(0, b.totalRows - b.staged);
  const rowsDoubled =
    b.outcomes.length - rowsB.size + Math.max(0, b.changes.length - a.changes.length) + Math.max(0, b.staged - b.totalRows) + Math.max(0, b.accounts.size - a.accounts.size);
  let balancesDifferent = 0;
  for (const [ref, doc] of a.accounts) if (b.accounts.get(ref) !== doc) balancesDifferent += 1;
  const other: string[] = [];
  const outcomeKey = (o: (typeof a.outcomes)[number]) => `${o.rowNumber}|${o.outcome}|${o.amountFils}|${o.fileAmountFils}|${o.reason}|${o.accountRef}`;
  const outcomesA = a.outcomes.map(outcomeKey).join("\n");
  const outcomesB = b.outcomes.map(outcomeKey).join("\n");
  if (outcomesA !== outcomesB) other.push("row outcomes differ");
  if (a.changes.join("\n") !== b.changes.join("\n")) other.push("account history differs");
  if (a.run !== b.run) other.push("run result differs");

  return { index, plan, lender, rows: target.key.rows, kills, staleWorkerRefused, rowsLost, rowsDoubled, balancesDifferent, otherDifferences: other };
}

const started = Date.now();
const replSet = await MongoMemoryReplSet.create({ replSet: { count: 1, storageEngine: "wiredTiger" } });
uri = replSet.getUri();
client = new MongoClient(uri);
await client.connect();
db = client.db(DB_NAME);
await ensureIndexes(db);
await client.db("admin").command({ setParameter: 1, transactionLifetimeLimitSeconds: TXN_LIFETIME_S });
const mongoVersion = String((await client.db("admin").command({ buildInfo: 1 })).version);

const rng = new Rng(SEED);
const results: ImportResult[] = [];
try {
  for (let i = 0; i < RUNS; i++) {
    const r = await oneImport(i, rng.fork(i));
    results.push(r);
    const bad = r.rowsLost + r.rowsDoubled + r.balancesDifferent + r.otherDifferences.length;
    process.stdout.write(`${String(i + 1).padStart(3)} ${r.plan.padEnd(32)} ${String(r.rows).padStart(5)} rows  kills ${r.kills}${r.staleWorkerRefused === null ? "" : `  stale write refused: ${r.staleWorkerRefused}`}${bad ? `  MISMATCH ${JSON.stringify(r)}` : ""}\n`);
  }
} finally {
  await client.close();
  await replSet.stop();
}

const sum = (f: (r: ImportResult) => number) => results.reduce((s, r) => s + f(r), 0);
const byPlan = Object.fromEntries(
  PLANS.map((p) => {
    const rs = results.filter((r) => r.plan === p);
    return [p, { imports: rs.length, kills: rs.reduce((s, r) => s + r.kills, 0) }];
  }),
);
const stale = results.filter((r) => r.staleWorkerRefused !== null);
const summary = {
  about:
    "Each import is loaded twice from the same synthetic file: once without interruption, and once by worker processes that are killed with SIGKILL (or paused and overtaken) at the listed points, then resumed. The two results are compared document by document: accounts, one outcome per row, account history, and the run's reconciliation.",
  command: "npm run crash",
  database: `MongoDB ${mongoVersion}, in-memory single-node replica set (mongodb-memory-server), wiredTiger, real transactions`,
  settings: { leaseMs: LEASE_MS, transactionLifetimeLimitSeconds: TXN_LIFETIME_S, seed: SEED },
  imports: results.length,
  rowsInTargetFiles: sum((r) => r.rows),
  processesKilled: sum((r) => r.kills),
  importsWithNoKill: results.filter((r) => r.kills === 0 && r.staleWorkerRefused === null).map((r) => ({ index: r.index, plan: r.plan })),
  staleWorkers: { overtaken: stale.length, writesRefused: stale.filter((r) => r.staleWorkerRefused).length },
  rowsLost: sum((r) => r.rowsLost),
  rowsDoubled: sum((r) => r.rowsDoubled),
  balancesDifferent: sum((r) => r.balancesDifferent),
  importsWithAnyDifference: results.filter((r) => r.rowsLost + r.rowsDoubled + r.balancesDifferent + r.otherDifferences.length > 0).length,
  byPlan,
  seconds: Math.round((Date.now() - started) / 100) / 10,
  results,
};
mkdirSync("data", { recursive: true });
writeFileSync("data/crash.json", JSON.stringify(summary, null, 2) + "\n");
console.log(
  `\n${summary.imports} imports, ${summary.processesKilled} worker processes killed, ${summary.staleWorkers.writesRefused} of ${summary.staleWorkers.overtaken} stale workers refused.` +
    `\nrows lost ${summary.rowsLost}, rows doubled ${summary.rowsDoubled}, balances different ${summary.balancesDifferent}, imports with any difference ${summary.importsWithAnyDifference}` +
    `\nWrote data/crash.json in ${summary.seconds}s`,
);
