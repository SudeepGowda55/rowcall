import { afterAll, beforeAll, expect, it } from "vitest";
import { collections } from "../src/db/collections.ts";
import { createWorkspace, resolveWorkspace } from "../src/db/workspace.ts";
import { advanceRun } from "../src/engine/load.ts";
import { readFile } from "../src/engine/read/index.ts";
import { intakeFile } from "../src/engine/runs.ts";
import { generateBaseFile } from "../src/samples/generator.ts";
import { presentAccount, presentChange, presentOutcome, presentRun } from "../src/server/present.ts";
import { startTestDb, type TestDb } from "./helpers/mongo.ts";

let t: TestDb;
beforeAll(async () => {
  t = await startTestDb("rowcall_privacy");
}, 180_000);
afterAll(async () => {
  await t?.stop();
});

it("never sends a raw name, phone or national ID in any response", async () => {
  const ws = await createWorkspace(t.db);
  const file = generateBaseFile("cedar", 5);
  const { run } = await intakeFile(t.db, { workspaceId: ws.id, expiresAt: ws.expiresAt, lenderSlug: "cedar", fileName: "f.csv", bytes: file.bytes });
  for (let i = 0; i < 50; i++) {
    const r = await advanceRun(t.client, t.db, { workspaceId: ws.id, runId: run._id, workerId: "w", budgetMs: 60_000, leaseMs: 5_000 });
    if (r.done) break;
  }

  // Every personal cell in the file, plus its digits-only form.
  const read = await readFile(file.bytes);
  const personal = new Set<string>();
  file.key.columns.forEach((col, i) => {
    if (col.field !== "borrowerName" && col.field !== "phone" && col.field !== "nationalId") return;
    for (const row of read.rows) {
      const v = (row.cells[i] ?? "").trim();
      if (v.length < 5) continue;
      personal.add(v);
      if (col.field !== "borrowerName") personal.add(v.replace(/\D/g, ""));
      else for (const part of v.split(/\s+/)) if (part.length >= 4) personal.add(part);
    }
  });
  expect(personal.size).toBeGreaterThan(100);

  const c = collections(t.db);
  const stored = (await c.runs.findOne({ _id: run._id }))!;
  const lender = (await c.lenders.findOne({ _id: stored.lenderId }))!;
  const payload = JSON.stringify({
    run: presentRun(stored, lender),
    rows: (await c.outcomes.find({ runId: run._id }).toArray()).map(presentOutcome),
    accounts: (await c.accounts.find({ workspaceId: ws.id }).toArray()).map(presentAccount),
    changes: (await c.accountChanges.find({ workspaceId: ws.id }).toArray()).map(presentChange),
  });
  const leaked = [...personal].filter((v) => payload.includes(v));
  expect(leaked).toEqual([]);
});

it("never adopts a workspace id the visitor made up", async () => {
  const made = "a".repeat(32);
  const ws = await resolveWorkspace(t.db, made);
  expect(ws.created).toBe(true);
  expect(ws.id).not.toBe(made);
  const again = await resolveWorkspace(t.db, ws.id);
  expect(again).toMatchObject({ id: ws.id, created: false });
});
