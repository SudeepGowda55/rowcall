import { ObjectId, type AnyBulkWriteOperation, type ClientSession, type Db, type MongoClient } from "mongodb";
import {
  ACTIVE_STATUSES,
  collections,
  type AccountChangeDoc,
  type AccountDoc,
  type FileTotal,
  type OutcomeDoc,
  type RowCounts,
  type RunDoc,
  type StagedRowDoc,
} from "../db/collections.ts";
import { Conflict, FencedOut, Invalid, NotFound, PlugPulled } from "./errors.ts";
import type { Account } from "./fields.ts";
import { reconcileRun } from "./reconcile.ts";
import { checkRow, compareAccount, decideRow, findDuplicates, mappedCells, type Cells, type Outcome } from "./rows.ts";
import { readStoredFile } from "./runs.ts";
import { parseMoney } from "./values/money.ts";

/** Points where a test or the crash script can pause or kill a worker. Production passes no hooks. */
export type HookPoint =
  | "lease-taken"
  | "staging-chunk-written"
  | "staged"
  | "batch-start"
  | "batch-written"
  | "batch-committed"
  | "before-release";

export type Hook = (point: HookPoint, info: { runId: ObjectId; token: number; checkpoint: number }) => Promise<void> | void;

export interface AdvanceInput {
  workspaceId: string;
  runId: ObjectId;
  /** Who is working, for the lease. Any string; a new one per request is fine. */
  workerId: string;
  budgetMs: number;
  leaseMs: number;
  hook?: Hook;
  /** For the demo's "pull the plug": abort the transaction of this batch (1 = the first batch of this call). */
  pullPlugAtBatch?: number;
  now?: () => number;
}

export interface AdvanceResult {
  status: RunDoc["status"];
  checkpoint: number;
  totalRows: number;
  batchesThisCall: number;
  /** Set when the call did not get to work. */
  busy: { reason: string; retryAfterMs: number } | null;
  /** Set when this worker stopped mid-batch: the lease is left to expire, like a crashed worker. */
  stoppedMidBatch: boolean;
  done: boolean;
}

const STAGE_CHUNK = 1000;
const TXN_OPTIONS = {
  readConcern: { level: "snapshot" as const },
  writeConcern: { w: "majority" as const },
  readPreference: "primary" as const,
};

function emptyCounts(): RowCounts {
  return { added: 0, updated: 0, unchanged: 0, held: 0, duplicate: 0 };
}

/**
 * Does as much of a run as fits the time budget, then returns. Anyone may call it again; an expired lease
 * is taken over and the run picks up at its last committed checkpoint.
 */
export async function advanceRun(client: MongoClient, db: Db, input: AdvanceInput): Promise<AdvanceResult> {
  const c = collections(db);
  const now = input.now ?? Date.now;
  const started = now();
  let run = await c.runs.findOne({ workspaceId: input.workspaceId, _id: input.runId });
  if (!run) throw new NotFound("No such run.");
  const result = (r: RunDoc, extra: Partial<AdvanceResult> = {}): AdvanceResult => ({
    status: r.status,
    checkpoint: r.checkpoint,
    totalRows: r.totalRows,
    batchesThisCall: 0,
    busy: null,
    stoppedMidBatch: false,
    done: r.status === "closed" || r.status === "does_not_add_up" || r.status === "rejected",
    ...extra,
  });
  if (!(ACTIVE_STATUSES as readonly string[]).includes(run.status)) {
    if (run.status === "closed" || run.status === "does_not_add_up") await releaseLender(db, run);
    return result(run);
  }

  const claim = await claimLender(db, run);
  if (!claim.ok) return result(run, { busy: { reason: claim.reason, retryAfterMs: 1000 } });

  // Take the lease. The fence goes up by one, so anything the previous holder still tries to write is refused.
  const leased = await c.runs.findOneAndUpdate(
    {
      workspaceId: input.workspaceId,
      _id: input.runId,
      status: { $in: [...ACTIVE_STATUSES] },
      $or: [{ lease: null }, { "lease.expiresAt": { $lte: new Date(now()) } }],
    },
    { $inc: { fence: 1 }, $set: { lease: { owner: input.workerId, expiresAt: new Date(now() + input.leaseMs) }, updatedAt: new Date(now()) } },
    { returnDocument: "after" },
  );
  if (!leased) {
    const current = (await c.runs.findOne({ workspaceId: input.workspaceId, _id: input.runId }))!;
    const wait = current.lease ? Math.max(0, current.lease.expiresAt.getTime() - now()) : 0;
    return result(current, { busy: { reason: "another worker holds this run", retryAfterMs: wait } });
  }
  run = leased;
  const token = run.fence;
  const ctx = { client, db, input, token, now };
  await input.hook?.("lease-taken", { runId: run._id, token, checkpoint: run.checkpoint });

  let batches = 0;
  let averageBatchMs = 0;
  try {
    while (true) {
      const elapsed = now() - started;
      if (run.status === "ready" || run.status === "staging") {
        const staged = await stage(ctx, run, started);
        run = staged.run;
        if (!staged.complete) break;
        continue;
      }
      if (run.status === "loading") {
        if (batches > 0 && elapsed + averageBatchMs * 1.5 > input.budgetMs) break;
        const t0 = now();
        const committed = await processBatch(ctx, run, batches + 1);
        batches += 1;
        averageBatchMs = averageBatchMs === 0 ? now() - t0 : (averageBatchMs * 2 + (now() - t0)) / 3;
        run = committed;
        await input.hook?.("batch-committed", { runId: run._id, token, checkpoint: run.checkpoint });
        continue;
      }
      if (run.status === "reconciling") {
        run = await finish(ctx, run);
        continue;
      }
      break;
    }
  } catch (error) {
    if (error instanceof PlugPulled) {
      const current = (await c.runs.findOne({ workspaceId: input.workspaceId, _id: input.runId }))!;
      return result(current, { batchesThisCall: batches, stoppedMidBatch: true });
    }
    if (error instanceof FencedOut) {
      const current = (await c.runs.findOne({ workspaceId: input.workspaceId, _id: input.runId }))!;
      return result(current, { batchesThisCall: batches, busy: { reason: "another worker took over this run", retryAfterMs: 0 } });
    }
    throw error;
  }

  await input.hook?.("before-release", { runId: run._id, token, checkpoint: run.checkpoint });
  // Hand the lease back so the next call can start at once. Only the current holder can do this.
  await c.runs.updateOne(
    { workspaceId: input.workspaceId, _id: input.runId, fence: token },
    { $set: { lease: null, updatedAt: new Date(now()) } },
  );
  if (run.status === "closed" || run.status === "does_not_add_up") await releaseLender(db, run);
  return result(run, { batchesThisCall: batches });
}

interface Ctx {
  client: MongoClient;
  db: Db;
  input: AdvanceInput;
  token: number;
  now: () => number;
}

/** Only one run per lender loads at a time, so two files never write the same accounts at once. */
async function claimLender(db: Db, run: RunDoc): Promise<{ ok: true } | { ok: false; reason: string }> {
  const c = collections(db);
  for (let attempt = 0; attempt < 2; attempt++) {
    const claimed = await c.lenders.findOneAndUpdate(
      { workspaceId: run.workspaceId, _id: run.lenderId, $or: [{ loadingRunId: null }, { loadingRunId: run._id }] },
      { $set: { loadingRunId: run._id } },
    );
    if (claimed) return { ok: true };
    const lender = await c.lenders.findOne({ workspaceId: run.workspaceId, _id: run.lenderId });
    if (!lender?.loadingRunId) continue;
    const other = await c.runs.findOne({ workspaceId: run.workspaceId, _id: lender.loadingRunId });
    if (other && (ACTIVE_STATUSES as readonly string[]).includes(other.status)) {
      return { ok: false, reason: `another file for this lender (${other.fileName}) is still loading; finish it first` };
    }
    await c.lenders.updateOne({ workspaceId: run.workspaceId, _id: run.lenderId, loadingRunId: lender.loadingRunId }, { $set: { loadingRunId: null } });
  }
  return { ok: false, reason: "could not claim the lender; try again" };
}

async function releaseLender(db: Db, run: RunDoc): Promise<void> {
  await collections(db).lenders.updateOne(
    { workspaceId: run.workspaceId, _id: run.lenderId, loadingRunId: run._id },
    { $set: { loadingRunId: null } },
  );
}

/** Updates the run only if this worker still holds the lease. */
async function fencedUpdate(ctx: Ctx, run: RunDoc, filter: Record<string, unknown>, update: Record<string, unknown>, session?: ClientSession): Promise<RunDoc> {
  const updated = await collections(ctx.db).runs.findOneAndUpdate(
    { workspaceId: ctx.input.workspaceId, _id: run._id, fence: ctx.token, ...filter },
    update,
    { returnDocument: "after", session },
  );
  if (!updated) throw new FencedOut();
  return updated;
}

/**
 * Copies raw rows into staged_rows, keyed by (fileId, rowNumber). Rows already there from an interrupted
 * attempt are skipped by the unique index, so staging can be repeated safely.
 */
async function stage(ctx: Ctx, run: RunDoc, started: number): Promise<{ run: RunDoc; complete: boolean }> {
  const c = collections(ctx.db);
  if (run.status === "ready") {
    run = await fencedUpdate(ctx, run, { status: "ready" }, { $set: { status: "staging", updatedAt: new Date(ctx.now()) } });
  }
  const { read } = await readStoredFile(ctx.db, ctx.input.workspaceId, run.fileId);
  if (read.rows.length !== run.totalRows) throw new Error("The stored file no longer reads the same way.");
  const dups = findDuplicates(read.rows, run.mapping);

  for (let start = run.stagedRows; start < read.rows.length; start += STAGE_CHUNK) {
    const docs: StagedRowDoc[] = read.rows.slice(start, start + STAGE_CHUNK).map((row, i) => ({
      _id: new ObjectId(),
      workspaceId: run.workspaceId,
      runId: run._id,
      fileId: run.fileId,
      rowNumber: row.rowNumber,
      seq: start + i,
      cells: row.cells,
      dup: dups.get(row.rowNumber) ?? null,
      expiresAt: run.expiresAt,
    }));
    try {
      await c.stagedRows.insertMany(docs, { ordered: false });
    } catch (error) {
      const writeErrors = (error as { writeErrors?: Array<{ code: number }> | { code: number } }).writeErrors;
      const list = Array.isArray(writeErrors) ? writeErrors : writeErrors ? [writeErrors] : [];
      if (list.length === 0 || list.some((e) => e.code !== 11000)) throw error;
    }
    await ctx.input.hook?.("staging-chunk-written", { runId: run._id, token: ctx.token, checkpoint: start });
    run = await fencedUpdate(ctx, run, { status: "staging" }, {
      $set: { stagedRows: start + docs.length, lease: { owner: ctx.input.workerId, expiresAt: new Date(ctx.now() + ctx.input.leaseMs) }, updatedAt: new Date(ctx.now()) },
    });
    if (start + docs.length < read.rows.length && ctx.now() - started > ctx.input.budgetMs) return { run, complete: false };
  }

  const staged = await c.stagedRows.countDocuments({ workspaceId: run.workspaceId, fileId: run.fileId });
  if (staged !== run.totalRows) throw new Error(`Staged ${staged} rows of ${run.totalRows}.`);

  run = await fencedUpdate(ctx, run, { status: "staging" }, {
    $set: {
      status: "loading",
      checkpoint: 0,
      fileTotal: fileTotal(read, run),
      "timings.loadStartedAt": new Date(ctx.now()),
      lease: { owner: ctx.input.workerId, expiresAt: new Date(ctx.now() + ctx.input.leaseMs) },
      updatedAt: new Date(ctx.now()),
    },
  });
  await ctx.input.hook?.("staged", { runId: run._id, token: ctx.token, checkpoint: 0 });
  return { run, complete: true };
}

/** The file's own outstanding total: its totals row, the API's declared total, or the sum of the raw cells. */
export function fileTotal(read: Awaited<ReturnType<typeof readStoredFile>>["read"], run: Pick<RunDoc, "mapping" | "options">): FileTotal | null {
  const position = run.mapping.outstandingBalance;
  if (position === undefined) return null;
  const unit = run.options.amountUnit;
  if (read.trailer) {
    const m = parseMoney(read.trailer.cells[position] ?? "", unit);
    if (m.ok) return { source: "trailer", fils: m.fils, unreadableRows: 0 };
  }
  if (read.declaredOutstanding) {
    const m = parseMoney(read.declaredOutstanding, unit);
    if (m.ok) return { source: "declared", fils: m.fils, unreadableRows: 0 };
  }
  let fils = 0;
  let unreadableRows = 0;
  for (const row of read.rows) {
    const m = parseMoney(row.cells[position] ?? "", unit);
    if (m.ok) fils += m.fils;
    else unreadableRows += 1;
  }
  return { source: "rows", fils, unreadableRows };
}

function toAccountFields(doc: AccountDoc): Account {
  return {
    accountRef: doc.accountRef,
    borrowerName: doc.borrowerName,
    phone: doc.phone,
    nationalId: doc.nationalId,
    product: doc.product,
    openingBalance: doc.openingBalance,
    chargesAdded: doc.chargesAdded,
    paymentsReceived: doc.paymentsReceived,
    outstandingBalance: doc.outstandingBalance,
    dueDate: doc.dueDate,
    daysPastDue: doc.daysPastDue,
    status: doc.status,
  };
}

/**
 * One batch in one transaction: account writes, one outcome per row, and the moved checkpoint.
 * The checkpoint update filters on run, fence token and expected checkpoint; if it matches nothing,
 * the whole transaction is aborted and none of the batch is kept.
 */
async function processBatch(ctx: Ctx, run: RunDoc, batchNumber: number): Promise<RunDoc> {
  const c = collections(ctx.db);
  const session = ctx.client.startSession();
  try {
    let committed: RunDoc | null = null;
    await ctx.input.hook?.("batch-start", { runId: run._id, token: ctx.token, checkpoint: run.checkpoint });
    await session.withTransaction(async () => {
      const t0 = ctx.now();
      const current = await c.runs.findOne(
        { workspaceId: ctx.input.workspaceId, _id: run._id, fence: ctx.token, status: "loading" },
        { session },
      );
      if (!current) throw new FencedOut();
      const from = current.checkpoint;
      const to = Math.min(from + current.batchSize, current.totalRows);
      const staged = await c.stagedRows
        .find({ workspaceId: current.workspaceId, fileId: current.fileId, seq: { $gte: from, $lt: to } }, { session })
        .sort({ seq: 1 })
        .toArray();
      if (staged.length !== to - from) throw new Error(`Expected ${to - from} staged rows from ${from}, found ${staged.length}.`);

      const decisions = staged.map((s) => ({ staged: s, decision: decideRow({ rowNumber: s.rowNumber, cells: s.cells }, current.mapping, current.options, s.dup) }));
      const refs = decisions.flatMap((d) => (d.decision.outcome === "ok" && d.decision.check.ok ? [d.decision.check.account.accountRef] : []));
      const existing = new Map(
        (await c.accounts.find({ workspaceId: current.workspaceId, lenderId: current.lenderId, accountRef: { $in: refs } }, { session }).toArray()).map(
          (a) => [a.accountRef, a],
        ),
      );

      const at = new Date(ctx.now());
      const counts = emptyCounts();
      const accountOps: AnyBulkWriteOperation<AccountDoc>[] = [];
      const changes: AccountChangeDoc[] = [];
      const outcomes: OutcomeDoc[] = [];
      for (const { staged: s, decision } of decisions) {
        let outcome: Outcome;
        let amount: number | null;
        if (decision.outcome === "ok" && decision.check.ok) {
          const account = decision.check.account;
          const stored = existing.get(account.accountRef) ?? null;
          const diff = compareAccount(stored ? toAccountFields(stored) : null, account);
          outcome = diff.outcome;
          amount = account.outstandingBalance;
          if (diff.outcome === "added") {
            accountOps.push({
              insertOne: {
                document: {
                  _id: new ObjectId(),
                  workspaceId: current.workspaceId,
                  lenderId: current.lenderId,
                  ...account,
                  version: 1,
                  lastRunId: current._id,
                  lastRunAt: current.createdAt,
                  createdAt: at,
                  updatedAt: at,
                  expiresAt: current.expiresAt,
                },
              },
            });
          } else if (diff.outcome === "updated") {
            accountOps.push({
              updateOne: {
                filter: { workspaceId: current.workspaceId, lenderId: current.lenderId, accountRef: account.accountRef, version: stored!.version },
                update: { $set: { ...diff.after, version: stored!.version + 1, lastRunId: current._id, lastRunAt: current.createdAt, updatedAt: at } },
              },
            });
          }
          if (diff.outcome !== "unchanged") {
            changes.push({
              _id: new ObjectId(),
              workspaceId: current.workspaceId,
              lenderId: current.lenderId,
              accountRef: account.accountRef,
              runId: current._id,
              rowNumber: s.rowNumber,
              kind: diff.outcome,
              before: diff.before,
              after: diff.after,
              at,
              expiresAt: current.expiresAt,
            });
          }
        } else {
          outcome = decision.outcome === "duplicate" ? "duplicate" : "held";
          amount = decision.check.ok ? decision.check.account.outstandingBalance : decision.check.outstandingFils;
        }
        counts[outcome] += 1;
        outcomes.push({
          _id: new ObjectId(),
          workspaceId: current.workspaceId,
          runId: current._id,
          fileId: current.fileId,
          lenderId: current.lenderId,
          rowNumber: s.rowNumber,
          seq: s.seq,
          outcome,
          accountRef: decision.check.ok ? decision.check.account.accountRef : decision.check.accountRef,
          amountFils: amount,
          fileAmountFils: amount,
          reason: outcome === "held" || outcome === "duplicate" ? decision.reason : null,
          problems: decision.check.ok ? [] : decision.check.problems,
          repairs: decision.check.repairs,
          fixedCells: null,
          history: [],
          at,
          expiresAt: current.expiresAt,
        });
      }

      if (accountOps.length > 0) {
        const written = await c.accounts.bulkWrite(accountOps, { session, ordered: true });
        const expectedUpdates = accountOps.filter((op) => "updateOne" in op).length;
        if (written.matchedCount !== expectedUpdates) throw new Conflict("An account changed under this batch; it will be retried.");
      }
      if (changes.length > 0) await c.accountChanges.insertMany(changes, { session });
      await c.outcomes.insertMany(outcomes, { session });

      if (ctx.input.pullPlugAtBatch === batchNumber) throw new PlugPulled();
      await ctx.input.hook?.("batch-written", { runId: current._id, token: ctx.token, checkpoint: from });

      const done = to >= current.totalRows;
      committed = await fencedUpdate(
        ctx,
        current,
        { status: "loading", checkpoint: from },
        {
          $set: {
            checkpoint: to,
            status: done ? "reconciling" : "loading",
            lease: { owner: ctx.input.workerId, expiresAt: new Date(ctx.now() + ctx.input.leaseMs) },
            updatedAt: at,
          },
          $inc: {
            "counts.added": counts.added,
            "counts.updated": counts.updated,
            "counts.unchanged": counts.unchanged,
            "counts.held": counts.held,
            "counts.duplicate": counts.duplicate,
            "timings.loadMs": ctx.now() - t0,
            "timings.batches": 1,
          },
        },
        session,
      );
    }, TXN_OPTIONS);
    if (!committed) throw new Error("The batch transaction ended without a result.");
    return committed;
  } finally {
    await session.endSession();
  }
}

/** Runs the reconciliation and closes the run, or marks it as not adding up. */
async function finish(ctx: Ctx, run: RunDoc): Promise<RunDoc> {
  const result = await reconcileRun(ctx.db, run);
  return fencedUpdate(ctx, run, { status: "reconciling" }, {
    $set: {
      status: result.addsUp ? "closed" : "does_not_add_up",
      reconcile: result,
      "timings.finishedAt": new Date(ctx.now()),
      updatedAt: new Date(ctx.now()),
    },
  });
}

/**
 * A person fixes a held row; only that row goes through again, in one transaction with the account write,
 * the outcome and the counts. The run is then reconciled again.
 */
export async function fixHeldRow(
  client: MongoClient,
  db: Db,
  input: { workspaceId: string; runId: ObjectId; rowNumber: number; values: Cells; now?: Date },
): Promise<{ run: RunDoc; outcome: OutcomeDoc } | { problems: ReturnType<typeof checkRow> & { ok: false } }> {
  const c = collections(db);
  const run = await c.runs.findOne({ workspaceId: input.workspaceId, _id: input.runId });
  if (!run) throw new NotFound("No such run.");
  if (run.status !== "closed" && run.status !== "does_not_add_up") throw new Conflict("Rows can be fixed once the run has finished loading.");
  const outcome = await c.outcomes.findOne({ workspaceId: input.workspaceId, runId: run._id, rowNumber: input.rowNumber });
  if (!outcome) throw new NotFound("No such row in this run.");
  if (outcome.outcome !== "held") throw new Conflict("Only held-back rows can be fixed.");
  const staged = await c.stagedRows.findOne({ workspaceId: input.workspaceId, fileId: run.fileId, rowNumber: input.rowNumber });
  if (!staged) throw new NotFound("The raw row is gone.");
  for (const field of Object.keys(input.values)) {
    if (run.mapping[field as keyof typeof run.mapping] === undefined) throw new Invalid(`This file has no column for ${field}.`);
  }

  const cells: Cells = { ...mappedCells({ rowNumber: staged.rowNumber, cells: staged.cells }, run.mapping), ...input.values };
  const check = checkRow(cells, run.options);
  if (!check.ok) return { problems: check };
  const account = check.account;
  const at = input.now ?? new Date();

  const session = client.startSession();
  let updatedOutcome: OutcomeDoc | null = null;
  try {
    await session.withTransaction(async () => {
      const current = await c.outcomes.findOne({ _id: outcome._id, workspaceId: input.workspaceId, outcome: "held" }, { session });
      if (!current) throw new Conflict("This row was fixed by someone else a moment ago.");
      const stored = await c.accounts.findOne({ workspaceId: run.workspaceId, lenderId: run.lenderId, accountRef: account.accountRef }, { session });
      if (stored && stored.lastRunAt > run.createdAt) {
        throw new Conflict("A newer file has already updated this account, so this older row cannot overwrite it.");
      }
      const diff = compareAccount(stored ? toAccountFields(stored) : null, account);
      if (diff.outcome === "added") {
        await c.accounts.insertOne(
          {
            _id: new ObjectId(),
            workspaceId: run.workspaceId,
            lenderId: run.lenderId,
            ...account,
            version: 1,
            lastRunId: run._id,
            lastRunAt: run.createdAt,
            createdAt: at,
            updatedAt: at,
            expiresAt: run.expiresAt,
          },
          { session },
        );
      } else if (diff.outcome === "updated") {
        const res = await c.accounts.updateOne(
          { _id: stored!._id, workspaceId: run.workspaceId, version: stored!.version },
          { $set: { ...diff.after, version: stored!.version + 1, lastRunId: run._id, lastRunAt: run.createdAt, updatedAt: at } },
          { session },
        );
        if (res.matchedCount !== 1) throw new Conflict("The account changed a moment ago; try again.");
      }
      if (diff.outcome !== "unchanged") {
        await c.accountChanges.insertOne(
          {
            _id: new ObjectId(),
            workspaceId: run.workspaceId,
            lenderId: run.lenderId,
            accountRef: account.accountRef,
            runId: run._id,
            rowNumber: input.rowNumber,
            kind: diff.outcome,
            before: diff.before,
            after: diff.after,
            at,
            expiresAt: run.expiresAt,
          },
          { session },
        );
      }
      updatedOutcome = await c.outcomes.findOneAndUpdate(
        { _id: outcome._id, workspaceId: input.workspaceId, outcome: "held" },
        {
          $set: {
            outcome: diff.outcome,
            accountRef: account.accountRef,
            amountFils: account.outstandingBalance,
            reason: null,
            problems: [],
            repairs: check.repairs,
            fixedCells: input.values,
            at,
          },
          $push: { history: { outcome: "held" as Outcome, reason: current.reason, at } },
        },
        { session, returnDocument: "after" },
      );
      await c.runs.updateOne(
        { _id: run._id, workspaceId: input.workspaceId },
        { $inc: { "counts.held": -1, [`counts.${diff.outcome}`]: 1 }, $set: { updatedAt: at } },
        { session },
      );
    }, TXN_OPTIONS);
  } finally {
    await session.endSession();
  }

  const fresh = (await c.runs.findOne({ workspaceId: input.workspaceId, _id: run._id }))!;
  const reconcile = await reconcileRun(db, fresh);
  const closed = await c.runs.findOneAndUpdate(
    { workspaceId: input.workspaceId, _id: run._id, status: { $in: ["closed", "does_not_add_up"] } },
    { $set: { reconcile, status: reconcile.addsUp ? "closed" : "does_not_add_up", updatedAt: new Date() } },
    { returnDocument: "after" },
  );
  return { run: closed ?? fresh, outcome: updatedOutcome! };
}
