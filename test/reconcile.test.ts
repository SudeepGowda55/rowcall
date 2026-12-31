import type { ObjectId } from "mongodb";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { collections } from "../src/db/collections.ts";
import { createWorkspace } from "../src/db/workspace.ts";
import { advanceRun, fixHeldRow } from "../src/engine/load.ts";
import { reconcileRun } from "../src/engine/reconcile.ts";
import { intakeFile } from "../src/engine/runs.ts";
import { formatFils } from "../src/engine/values/money.ts";
import { startTestDb, type TestDb } from "./helpers/mongo.ts";

let t: TestDb;
beforeAll(async () => {
  t = await startTestDb("rowcall_reconcile");
}, 180_000);
afterAll(async () => {
  await t?.stop();
});

const HEADER = "Account No,Customer Name,Mobile,Emirates ID,Product,Opening Balance,Charges,Payments,Outstanding,Due Date,DPD,Status";
const ROWS = 20;
/** Row 2 of the file is the header; data row i (1-based) is file row i + 1. */
const MISTYPED = 5; // outstanding written as 700.00 where opening + charges - payments is 850.00 + i * 10
const UNREADABLE = 9; // outstanding written as "N/A"

function opening(i: number) {
  return 100_000 + i * 1_000;
}
/** The true outstanding balance of data row i, in fils. */
function outstanding(i: number) {
  return opening(i) + 5_000 - 20_000;
}
const money = (fils: number) => `"${formatFils(fils)}"`;
const NAMES = ["Omar Haddad", "Aisha Nair", "Layla Rahman", "Yusuf Karim", "Mariam Saleh"];

/**
 * A small file in Lender Alder's usual layout. Two rows are held back: one whose outstanding balance was typed
 * wrong, and one whose outstanding cell cannot be read. `trailer` adds a totals row; it is given the total the
 * lender's own system would state: every amount as written, and the unreadable one at its real value.
 */
function file(options: { trailer?: (stated: number) => number } = {}) {
  const lines = [HEADER];
  let stated = 0;
  for (let i = 1; i <= ROWS; i++) {
    stated += i === MISTYPED ? 70_000 : outstanding(i);
    const written = i === MISTYPED ? money(70_000) : i === UNREADABLE ? "N/A" : money(outstanding(i));
    lines.push(
      [
        `A-${1000 + i}`,
        NAMES[i % NAMES.length]!,
        `+971 50 000 ${String(1000 + i)}`,
        `000-1985-${String(1_234_500 + i)}-1`,
        "Personal Loan",
        money(opening(i)),
        "50.00",
        "200.00",
        written,
        `${String(1 + (i % 27)).padStart(2, "0")}/03/2026`,
        String(i),
        "Current",
      ].join(","),
    );
  }
  if (options.trailer) lines.push(`Total,,,,,,,,${money(options.trailer(stated))},,,`);
  return { bytes: new TextEncoder().encode(lines.join("\n") + "\n") };
}

async function loadToEnd(bytes: Uint8Array) {
  const ws = await createWorkspace(t.db);
  const { run } = await intakeFile(t.db, { workspaceId: ws.id, expiresAt: ws.expiresAt, lenderSlug: "alder", fileName: "small.csv", bytes, batchSize: 7 });
  expect(run.status).toBe("ready");
  for (let i = 0; i < 20; i++) {
    const r = await advanceRun(t.client, t.db, { workspaceId: ws.id, runId: run._id, workerId: "w", budgetMs: 60_000, leaseMs: 5_000 });
    if (r.done) break;
  }
  const loaded = (await collections(t.db).runs.findOne({ _id: run._id }))!;
  expect(loaded.counts.held).toBe(2);
  return { workspaceId: ws.id, runId: run._id, run: loaded };
}

async function fix(ws: { workspaceId: string; runId: ObjectId }, dataRow: number, outstandingText: string) {
  const r = await fixHeldRow(t.client, t.db, { workspaceId: ws.workspaceId, runId: ws.runId, rowNumber: dataRow + 1, values: { outstandingBalance: outstandingText } });
  if ("problems" in r) throw new Error(`fix was refused: ${r.problems.problems[0]!.reason}`);
  return r;
}

describe("a person's correction and the money check", () => {
  it("keeps the file's own amount on the outcome, apart from what was loaded", async () => {
    const ws = await loadToEnd(file().bytes);
    const c = collections(t.db).outcomes;
    const mistyped = (await c.findOne({ runId: ws.runId, rowNumber: MISTYPED + 1 }))!;
    const unreadable = (await c.findOne({ runId: ws.runId, rowNumber: UNREADABLE + 1 }))!;
    expect(mistyped.fileAmountFils).toBe(70_000);
    expect(unreadable.fileAmountFils).toBeNull();

    await fix(ws, MISTYPED, formatFils(outstanding(MISTYPED)));
    const after = (await c.findOne({ runId: ws.runId, rowNumber: MISTYPED + 1 }))!;
    expect(after.fileAmountFils).toBe(70_000);
    expect(after.amountFils).toBe(outstanding(MISTYPED));
  });

  it("counts a changed amount as a correction when the total was summed from the rows", async () => {
    const ws = await loadToEnd(file().bytes);
    expect(ws.run.status).toBe("closed");
    expect(ws.run.fileTotal!.source).toBe("rows");

    const r = await fix(ws, MISTYPED, formatFils(outstanding(MISTYPED)));
    const rec = r.run.reconcile!;
    expect(r.run.status).toBe("closed");
    expect(rec.addsUp).toBe(true);
    expect(rec.money.corrections).toBe(outstanding(MISTYPED) - 70_000);
    expect(rec.money.correctedRows).toBe(1);
    expect(rec.money.fileTotal).toBe(rec.money.loaded + rec.money.heldBack + rec.money.duplicates - rec.money.corrections);
    expect(rec.sentence).toContain(`1 row was corrected by a person, changing the total by ${formatFils(outstanding(MISTYPED) - 70_000)}`);

    // The unreadable cell was not in the summed total, so its whole corrected amount is a correction.
    const r2 = await fix(ws, UNREADABLE, formatFils(outstanding(UNREADABLE)));
    const rec2 = r2.run.reconcile!;
    expect(rec2.addsUp).toBe(true);
    expect(rec2.money.correctedRows).toBe(2);
    expect(rec2.money.corrections).toBe(outstanding(MISTYPED) - 70_000 + outstanding(UNREADABLE));
    expect(rec2.sentence).toContain("2 rows were corrected by a person");
  });

  it("lets a corrected unreadable amount close the gap against a stated total, without calling it a correction", async () => {
    const ws = await loadToEnd(file({ trailer: (stated) => stated }).bytes);
    expect(ws.run.fileTotal!.source).toBe("trailer");
    // The stated total includes the row whose cell cannot be read, so the run is short until a person fixes it.
    expect(ws.run.status).toBe("does_not_add_up");
    expect(ws.run.reconcile!.money.difference).toBe(outstanding(UNREADABLE));

    const r1 = await fix(ws, UNREADABLE, formatFils(outstanding(UNREADABLE)));
    expect(r1.run.status).toBe("closed");
    expect(r1.run.reconcile!.money.corrections).toBe(0);
    expect(r1.run.reconcile!.money.correctedRows).toBe(0);
    expect(r1.run.reconcile!.sentence).not.toContain("corrected by a person");

    // A readable amount that a person changes is a correction, whatever the total's source.
    const r2 = await fix(ws, MISTYPED, formatFils(outstanding(MISTYPED)));
    const rec = r2.run.reconcile!;
    expect(r2.run.status).toBe("closed");
    expect(rec.money.correctedRows).toBe(1);
    expect(rec.money.corrections).toBe(outstanding(MISTYPED) - 70_000);
  });

  it("still fails when money is really missing", async () => {
    // The lender's totals row claims 10.00 more than the rows hold.
    const ws = await loadToEnd(file({ trailer: (stated) => stated + 1_000 }).bytes);
    await fix(ws, UNREADABLE, formatFils(outstanding(UNREADABLE)));
    const r = await fix(ws, MISTYPED, formatFils(outstanding(MISTYPED)));
    expect(r.run.status).toBe("does_not_add_up");
    expect(r.run.reconcile!.money.difference).toBe(1_000);
    expect(r.run.reconcile!.sentence).toContain("10.00 short");
    expect(r.run.reconcile!.sentence).toContain("1 row was corrected by a person");
  });

  it("still fails when a loaded amount changed without a person's correction", async () => {
    const ws = await loadToEnd(file().bytes);
    await fix(ws, MISTYPED, formatFils(outstanding(MISTYPED)));
    // Something other than a fix moves a loaded amount by 1 fils.
    await collections(t.db).outcomes.updateOne({ runId: ws.runId, rowNumber: 3 }, { $inc: { amountFils: 1 } });
    const run = (await collections(t.db).runs.findOne({ _id: ws.runId }))!;
    const rec = await reconcileRun(t.db, run);
    expect(rec.addsUp).toBe(false);
    expect(rec.money.difference).toBe(-1);
    expect(rec.money.corrections).toBe(outstanding(MISTYPED) - 70_000);
  });
});
