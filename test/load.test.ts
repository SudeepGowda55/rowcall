import { ObjectId } from "mongodb";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { collections } from "../src/db/collections.ts";
import { createWorkspace } from "../src/db/workspace.ts";
import { hitRateLimit } from "../src/db/rate-limit.ts";
import { NotFound } from "../src/engine/errors.ts";
import { lenderHealth } from "../src/engine/health.ts";
import { advanceRun, fixHeldRow, type AdvanceInput } from "../src/engine/load.ts";
import { decideRun, intakeFile, settleColumns } from "../src/engine/runs.ts";
import { generateBaseFile, generateVariantFile } from "../src/samples/generator.ts";
import { startTestDb, type TestDb } from "./helpers/mongo.ts";

let t: TestDb;
beforeAll(async () => {
  t = await startTestDb();
}, 180_000);
afterAll(async () => {
  await t?.stop();
});

const SEED = 99;

async function workspace() {
  const ws = await createWorkspace(t.db);
  return { workspaceId: ws.id, expiresAt: ws.expiresAt };
}

async function upload(ws: { workspaceId: string; expiresAt: Date }, bytes: Uint8Array, name = "file.csv", batchSize = 40) {
  return intakeFile(t.db, { ...ws, lenderSlug: "alder", fileName: name, bytes, batchSize });
}

function advance(ws: { workspaceId: string }, runId: ObjectId, extra: Partial<AdvanceInput> = {}) {
  return advanceRun(t.client, t.db, { workspaceId: ws.workspaceId, runId, workerId: "test", budgetMs: 60_000, leaseMs: 5_000, ...extra });
}

async function runToEndFor(ws: { workspaceId: string }, runId: ObjectId) {
  return (await runToEnd(ws, runId)).status;
}

async function runToEnd(ws: { workspaceId: string }, runId: ObjectId) {
  for (let i = 0; i < 200; i++) {
    const r = await advance(ws, runId);
    if (r.done) return r;
  }
  throw new Error("run did not finish");
}

/** Accounts as comparable plain objects. */
async function snapshot(workspaceId: string) {
  const accounts = await collections(t.db).accounts.find({ workspaceId }).sort({ accountRef: 1 }).toArray();
  return accounts.map(({ _id, workspaceId: _w, lenderId: _l, lastRunId: _r, lastRunAt: _a, createdAt: _c, updatedAt: _u, expiresAt: _e, ...rest }) => rest);
}

async function outcomeMap(workspaceId: string, runId: ObjectId) {
  const rows = await collections(t.db).outcomes.find({ workspaceId, runId }).sort({ rowNumber: 1 }).toArray();
  return rows.map((o) => `${o.rowNumber}:${o.outcome}:${o.amountFils}`);
}

describe("loading a file", () => {
  it("loads every row and closes only when rows and money add up", async () => {
    const ws = await workspace();
    const base = generateBaseFile("alder", SEED);
    const { run } = await upload(ws, base.bytes);
    expect(run.status).toBe("ready");
    expect(run.formatVersion).toBe(1);
    const end = await runToEnd(ws, run._id);
    expect(end.status).toBe("closed");

    const stored = (await collections(t.db).runs.findOne({ _id: run._id }))!;
    const r = stored.reconcile!;
    expect(r.addsUp).toBe(true);
    expect(r.countsAgree).toBe(true);
    expect(r.rows.inFile).toBe(base.key.rows);
    expect(r.rows.added + r.rows.updated + r.rows.unchanged + r.rows.heldBack + r.rows.duplicates).toBe(base.key.rows);
    expect(r.rows.heldBack).toBe(base.key.bad.length);
    expect(r.rows.duplicates).toBe(base.key.duplicates.length);
    expect(r.money.difference).toBe(0);
    const changes = await collections(t.db).accountChanges.countDocuments({ workspaceId: ws.workspaceId, runId: run._id });
    expect(changes).toBe(r.rows.added);
  });

  it("treats the same file sent twice as nothing new", async () => {
    const ws = await workspace();
    const base = generateBaseFile("alder", SEED);
    const first = await upload(ws, base.bytes);
    await runToEnd(ws, first.run._id);
    const before = await snapshot(ws.workspaceId);
    const again = await upload(ws, base.bytes, "copy.csv");
    expect(again.sameFile).toBe(true);
    expect(again.run._id.equals(first.run._id)).toBe(true);
    expect(await collections(t.db).runs.countDocuments({ workspaceId: ws.workspaceId })).toBe(1);
    expect(await snapshot(ws.workspaceId)).toEqual(before);
  });

  it("counts unchanged rows without rewriting them, and keeps before and after for changes", async () => {
    const ws = await workspace();
    const base = generateBaseFile("alder", SEED);
    const first = await upload(ws, base.bytes);
    await runToEnd(ws, first.run._id);
    // Same rows, different bytes: an extra blank line at the end, and one status changed.
    const text = new TextDecoder().decode(base.bytes).replace(",Current\r\n", ",30+\r\n").replace(",Current\n", ",30+\n") + "\n";
    const second = await upload(ws, new TextEncoder().encode(text), "month2.csv");
    expect(second.sameFile).toBe(false);
    expect(second.run.status).toBe("ready");
    await runToEnd(ws, second.run._id);
    const run = (await collections(t.db).runs.findOne({ _id: second.run._id }))!;
    expect(run.counts.updated).toBe(1);
    expect(run.counts.added).toBe(0);
    expect(run.counts.unchanged).toBe(run.totalRows - 1 - run.counts.held - run.counts.duplicate);
    expect(run.reconcile!.addsUp).toBe(true);
    const unchangedRef = (await collections(t.db).outcomes.findOne({ runId: run._id, outcome: "unchanged" }))!.accountRef!;
    const account = (await collections(t.db).accounts.findOne({ workspaceId: ws.workspaceId, accountRef: unchangedRef }))!;
    expect(account.version).toBe(1);
    expect(account.lastRunId.equals(first.run._id)).toBe(true);
    const change = (await collections(t.db).accountChanges.findOne({ runId: run._id, kind: "updated" }))!;
    expect(change.before).toEqual({ status: "Current" });
    expect(change.after).toEqual({ status: "30+" });
  });
});

describe("crashes", () => {
  it("keeps nothing of a batch whose transaction was aborted, and picks up from the last checkpoint", async () => {
    const base = generateBaseFile("alder", SEED);
    const clean = await workspace();
    const cleanRun = await upload(clean, base.bytes);
    await runToEnd(clean, cleanRun.run._id);

    const ws = await workspace();
    const { run } = await upload(ws, base.bytes);
    const r1 = await advance(ws, run._id, { pullPlugAtBatch: 3, leaseMs: 300 });
    expect(r1.stoppedMidBatch).toBe(true);
    expect(r1.checkpoint).toBe(2 * 40);
    expect(await collections(t.db).outcomes.countDocuments({ runId: run._id })).toBe(80);

    const tooSoon = await advance(ws, run._id);
    expect(tooSoon.busy).not.toBeNull();
    await new Promise((r) => setTimeout(r, 350));
    await runToEnd(ws, run._id);

    expect(await snapshot(ws.workspaceId)).toEqual(await snapshot(clean.workspaceId));
    expect(await outcomeMap(ws.workspaceId, run._id)).toEqual(await outcomeMap(clean.workspaceId, cleanRun.run._id));
  });

  it("refuses the writes of a slow old worker after a takeover", async () => {
    const base = generateBaseFile("alder", SEED);
    const clean = await workspace();
    const cleanRun = await upload(clean, base.bytes);
    await runToEnd(clean, cleanRun.run._id);

    const ws = await workspace();
    const { run } = await upload(ws, base.bytes);
    await advance(ws, run._id, { budgetMs: 1 }); // stage and load one batch

    let release!: () => void;
    let paused!: () => void;
    const pausedAt = new Promise<void>((r) => (paused = r));
    const old = advance(ws, run._id, {
      workerId: "old",
      leaseMs: 200,
      hook: async (point) => {
        if (point === "batch-start") {
          paused();
          await new Promise<void>((r) => (release = r));
        }
      },
    });
    await pausedAt;
    await new Promise((r) => setTimeout(r, 250));
    const taken = await advance(ws, run._id, { workerId: "new", budgetMs: 1 });
    expect(taken.busy).toBeNull();
    expect(taken.batchesThisCall).toBe(1);
    release();
    const oldResult = await old;
    expect(oldResult.busy?.reason).toContain("took over");
    expect(oldResult.batchesThisCall).toBe(0);

    await runToEnd(ws, run._id);
    expect(await snapshot(ws.workspaceId)).toEqual(await snapshot(clean.workspaceId));
    expect(await outcomeMap(ws.workspaceId, run._id)).toEqual(await outcomeMap(clean.workspaceId, cleanRun.run._id));
  });
});

describe("people in the loop", () => {
  it("lets a person fix a held row and sends only that row again", async () => {
    const ws = await workspace();
    const base = generateBaseFile("alder", SEED);
    const { run } = await upload(ws, base.bytes);
    await runToEnd(ws, run._id);
    const held = (await collections(t.db).outcomes.findOne({ runId: run._id, outcome: "held", "problems.field": "phone" }))!;
    expect(held).toBeTruthy();
    const before = (await collections(t.db).runs.findOne({ _id: run._id }))!;

    const bad = await fixHeldRow(t.client, t.db, { workspaceId: ws.workspaceId, runId: run._id, rowNumber: held.rowNumber, values: { phone: "not a phone" } });
    expect("problems" in bad).toBe(true);

    const fixed = await fixHeldRow(t.client, t.db, { workspaceId: ws.workspaceId, runId: run._id, rowNumber: held.rowNumber, values: { phone: "+971500009999" } });
    if ("problems" in fixed) throw new Error("expected the fix to load");
    expect(fixed.outcome.outcome).toBe("added");
    expect(fixed.outcome.history).toHaveLength(1);
    expect(fixed.run.counts.held).toBe(before.counts.held - 1);
    expect(fixed.run.counts.added).toBe(before.counts.added + 1);
    expect(fixed.run.reconcile!.addsUp).toBe(true);
    expect(await collections(t.db).outcomes.countDocuments({ runId: run._id })).toBe(before.totalRows);
  });

  it("waits for a person on an unclear column, then stops on a risky change until decided", async () => {
    const ws = await workspace();
    const first = await upload(ws, generateBaseFile("alder", SEED).bytes);
    await runToEnd(ws, first.run._id);

    const fils = generateVariantFile({ lender: "alder", variant: "unit-fils", seed: SEED });
    const { run } = await upload(ws, fils.bytes, "fils.csv");
    expect(run.status).toBe("stopped");
    expect(run.changes.find((c) => c.risky)?.kind).toBe("amount_scale");
    expect((await advance(ws, run._id)).status).toBe("stopped");
    const decided = await decideRun(t.db, ws.workspaceId, run._id, "convert");
    expect(decided.status).toBe("ready");
    expect(decided.options.amountUnit).toBe("fils");
    const end = await runToEnd(ws, run._id);
    expect(end.status).toBe("closed");
    expect((await lenderHealth(t.db, ws.workspaceId)).find((h) => h.lender === "alder")!.riskyChangesStopped).toBe(1);
  });

  it("settles unclear columns", async () => {
    const ws = await workspace();
    const text = "Ref,Person A,Person B,Owed,Opening,Fees,Paid,Due\n" +
      Array.from({ length: 30 }, (_, i) => `A-${1000 + i},Omar Haddad${i},Aisha Nair${i},${100 + i}.00,${100 + i}.00,0.00,0.00,1${i % 9}/03/2026`).join("\n");
    const { run } = await intakeFile(t.db, { ...ws, lenderSlug: "birch", fileName: "odd.csv", bytes: new TextEncoder().encode(text) });
    expect(run.status).toBe("waiting_for_person");
    const answers: Record<number, string | null> = {};
    for (const c of run.columns) if (c.decision === "person") answers[c.position] = null;
    answers[1] = "borrowerName";
    answers[2] = null;
    const owed = run.columns.find((c) => c.header === "Owed")!;
    expect(owed.decision).toBe("person");
    answers[owed.position] = "outstandingBalance";
    const settled = await settleColumns(t.db, ws.workspaceId, run._id, answers as never);
    expect(settled.status).toBe("ready");
    expect(settled.mapping.borrowerName).toBe(1);
    expect(settled.mapping.outstandingBalance).toBe(owed.position);
    expect(settled.formatVersion).toBe(1);
    expect(settled.timings.waitingSince).toBeNull();
    expect(await runToEndFor(ws, settled._id)).toBe("closed");
  });
});

describe("isolation and limits", () => {
  it("hides other workspaces' runs", async () => {
    const a = await workspace();
    const b = await workspace();
    const { run } = await upload(a, generateBaseFile("alder", SEED).bytes);
    await expect(advance(b, run._id)).rejects.toBeInstanceOf(NotFound);
    await expect(decideRun(t.db, b.workspaceId, run._id, "reject")).rejects.toBeInstanceOf(NotFound);
  });

  it("rate-limits per IP in MongoDB", async () => {
    const rule = { action: "test", limit: 3, windowMs: 60_000 };
    const results = [];
    for (let i = 0; i < 4; i++) results.push(await hitRateLimit(t.db, "203.0.113.9", rule, 1_000_000));
    expect(results.map((r) => r.ok)).toEqual([true, true, true, false]);
    expect((await hitRateLimit(t.db, "203.0.113.10", rule, 1_000_000)).ok).toBe(true);
  });
});
