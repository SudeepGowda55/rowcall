import { ObjectId } from "mongodb";
import { NextRequest } from "next/server";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { collections, type RunDoc } from "../src/db/collections.ts";
import { RATE_RULES } from "../src/db/rate-limit.ts";
import { createWorkspace } from "../src/db/workspace.ts";
import { WorkspaceFull } from "../src/engine/errors.ts";
import { WORKSPACE_LIMITS } from "../src/engine/limits.ts";
import { intakeFile } from "../src/engine/runs.ts";
import { SAMPLES } from "../src/samples/catalog.ts";
import { generateBaseFile } from "../src/samples/generator.ts";
import { WORKSPACE_COOKIE } from "../src/server/http.ts";
import * as filesRoute from "../src/app/api/lenders/[lender]/files/route.ts";
import * as pullsRoute from "../src/app/api/lenders/[lender]/pulls/route.ts";
import * as samplesRoute from "../src/app/api/lenders/[lender]/samples/route.ts";
import * as pullAdvanceRoute from "../src/app/api/pulls/[pullId]/advance/route.ts";
import * as columnsRoute from "../src/app/api/runs/[runId]/columns/route.ts";
import * as decisionRoute from "../src/app/api/runs/[runId]/decision/route.ts";
import * as fixRoute from "../src/app/api/runs/[runId]/rows/[rowNumber]/fix/route.ts";
import * as catalogRoute from "../src/app/api/samples/route.ts";
import { startTestDb, type TestDb } from "./helpers/mongo.ts";

let t: TestDb;
beforeAll(async () => {
  t = await startTestDb("rowcall_limits");
  // The routes reach the database through getDb(), which reads these.
  process.env.MONGODB_URI = t.uri;
  process.env.MONGODB_DB = "rowcall_limits";
}, 180_000);
afterAll(async () => {
  const cached = (globalThis as { __rowcallMongo?: { client: { close: () => Promise<void> } } }).__rowcallMongo;
  await cached?.client.close();
  await t?.stop();
});

function request(path: string, options: { ip: string; cookie?: string; body?: unknown; raw?: Uint8Array; method?: string }) {
  const headers: Record<string, string> = { "x-forwarded-for": options.ip };
  if (options.cookie) headers.cookie = `${WORKSPACE_COOKIE}=${options.cookie}`;
  if (options.body !== undefined) headers["content-type"] = "application/json";
  if (options.raw) headers["content-type"] = "text/csv";
  return new NextRequest(new URL(path, "http://rowcall.test"), {
    method: options.method ?? "POST",
    headers,
    body: options.raw ? (options.raw as BodyInit) : options.body === undefined ? undefined : JSON.stringify(options.body),
  });
}

const params = <T extends Record<string, string>>(p: T) => ({ params: Promise.resolve(p) });
const cookieOf = (res: Response) => /rowcall_ws=([^;]+)/.exec(res.headers.get("set-cookie") ?? "")?.[1];

describe("rate limits", () => {
  it("limits new workspaces per IP, but not requests that already have one", async () => {
    const ip = "203.0.113.21";
    let cookie: string | undefined;
    for (let i = 0; i < RATE_RULES.workspace.limit; i++) {
      const res = await catalogRoute.GET(request("/api/samples", { ip, method: "GET" }));
      expect(res.status).toBe(200);
      cookie ??= cookieOf(res);
    }
    const refused = await catalogRoute.GET(request("/api/samples", { ip, method: "GET" }));
    expect(refused.status).toBe(429);
    expect(refused.headers.get("retry-after")).toMatch(/^\d+$/);
    expect(cookieOf(refused)).toBeUndefined();
    expect((await refused.json()).error.message).toMatch(/new workspaces/);

    expect(cookie).toBeDefined();
    const known = await catalogRoute.GET(request("/api/samples", { ip, cookie, method: "GET" }));
    expect(known.status).toBe(200);
    const other = await catalogRoute.GET(request("/api/samples", { ip: "203.0.113.22", method: "GET" }));
    expect(other.status).toBe(200);
  });

  const runId = new ObjectId().toHexString();
  const cases = [
    { name: "fixing a row", rule: RATE_RULES.fix, call: (req: NextRequest) => fixRoute.POST(req, params({ runId, rowNumber: "2" })), body: { values: { phone: "+971500001234" } } },
    { name: "settling columns", rule: RATE_RULES.columns, call: (req: NextRequest) => columnsRoute.POST(req, params({ runId })), body: { columns: [{ position: 0, field: null }] } },
    { name: "deciding on a change", rule: RATE_RULES.decision, call: (req: NextRequest) => decisionRoute.POST(req, params({ runId })), body: { action: "reject" } },
    { name: "starting a pull", rule: RATE_RULES.pull, call: (req: NextRequest) => pullsRoute.POST(req, params({ lender: "nobody" })), body: {} },
    { name: "advancing a pull", rule: RATE_RULES.advance, call: (req: NextRequest) => pullAdvanceRoute.POST(req, params({ pullId: runId })), body: {} },
  ];
  cases.forEach((c, n) => {
    it(`limits ${c.name} per IP`, async () => {
      const ws = await createWorkspace(t.db);
      const ip = `198.51.100.${n + 1}`;
      for (let i = 0; i < c.rule.limit; i++) {
        const res = await c.call(request("/x", { ip, cookie: ws.id, body: c.body }));
        expect(res.status).not.toBe(429);
      }
      const res = await c.call(request("/x", { ip, cookie: ws.id, body: c.body }));
      expect(res.status).toBe(429);
      expect((await res.json()).error.message).toMatch(/Too many requests/);
      const elsewhere = await c.call(request("/x", { ip: `198.51.100.${n + 101}`, cookie: ws.id, body: c.body }));
      expect(elsewhere.status).not.toBe(429);
    });
  });
});

describe("workspace limits", () => {
  /** Stands in for files already loaded, without loading them. */
  async function fill(workspaceId: string, expiresAt: Date, runs: Array<{ rows: number; status?: RunDoc["status"] }>) {
    const lender = (await collections(t.db).lenders.findOne({ workspaceId, slug: "birch" }))!;
    await collections(t.db).runs.insertMany(
      runs.map((r, i) => ({
        _id: new ObjectId(),
        workspaceId,
        lenderId: lender._id,
        sha256: `filler-${i}`,
        status: r.status ?? "closed",
        totalRows: r.rows,
        createdAt: new Date(),
        expiresAt,
      })) as unknown as RunDoc[],
    );
  }

  it("refuses a file past the file limit, not counting rejected files", async () => {
    const ws = await createWorkspace(t.db);
    const base = generateBaseFile("alder", 3);
    await fill(ws.id, ws.expiresAt, [
      ...Array.from({ length: WORKSPACE_LIMITS.files - 1 }, () => ({ rows: 10 })),
      { rows: 10, status: "rejected" as const },
    ]);
    const input = { workspaceId: ws.id, expiresAt: ws.expiresAt, lenderSlug: "alder", fileName: "a.csv", bytes: base.bytes };
    const first = await intakeFile(t.db, input);
    expect(first.sameFile).toBe(false);

    const other = generateBaseFile("alder", 4);
    const refused = intakeFile(t.db, { ...input, fileName: "b.csv", bytes: other.bytes });
    await expect(refused).rejects.toBeInstanceOf(WorkspaceFull);
    await expect(refused).rejects.toThrow(`This workspace already holds ${WORKSPACE_LIMITS.files} files`);
    expect(await collections(t.db).files.countDocuments({ workspaceId: ws.id })).toBe(1);

    // The same file again is not a new file, so it is still answered.
    expect((await intakeFile(t.db, input)).sameFile).toBe(true);
  });

  it("refuses a file that would take the workspace past the row limit", async () => {
    const base = generateBaseFile("alder", 3);
    const rows = base.key.rows;

    const exact = await createWorkspace(t.db);
    await fill(exact.id, exact.expiresAt, [{ rows: WORKSPACE_LIMITS.rows - rows }]);
    const fits = await intakeFile(t.db, { workspaceId: exact.id, expiresAt: exact.expiresAt, lenderSlug: "alder", fileName: "a.csv", bytes: base.bytes });
    expect(fits.run.totalRows).toBe(rows);

    const over = await createWorkspace(t.db);
    await fill(over.id, over.expiresAt, [{ rows: WORKSPACE_LIMITS.rows - rows + 1 }]);
    const refused = intakeFile(t.db, { workspaceId: over.id, expiresAt: over.expiresAt, lenderSlug: "alder", fileName: "a.csv", bytes: base.bytes });
    await expect(refused).rejects.toBeInstanceOf(WorkspaceFull);
    await expect(refused).rejects.toThrow(/rows/);
    expect(await collections(t.db).files.countDocuments({ workspaceId: over.id })).toBe(0);
  });

  it("answers an upload into a full workspace with a clean 4xx and a plain sentence", async () => {
    const ws = await createWorkspace(t.db);
    await fill(ws.id, ws.expiresAt, Array.from({ length: WORKSPACE_LIMITS.files }, () => ({ rows: 10 })));
    const res = await filesRoute.POST(
      request("/api/lenders/alder/files?name=a.csv", { ip: "192.0.2.50", cookie: ws.id, raw: generateBaseFile("alder", 5).bytes }),
      params({ lender: "alder" }),
    );
    expect(res.status).toBe(409);
    const body = await res.json();
    expect(body.error.code).toBe("workspace_full");
    expect(body.error.message).toMatch(new RegExp(`^This workspace already holds ${WORKSPACE_LIMITS.files} files\\b.*\\.$`));
  });

  it("fits every prepared sample for every lender, and each lender's API pull, in one workspace", async () => {
    const first = await catalogRoute.GET(request("/api/samples", { ip: "192.0.2.60", method: "GET" }));
    const cookie = cookieOf(first)!;
    for (const [n, lender] of (["alder", "birch", "cedar"] as const).entries()) {
      // One address per lender keeps this under the per-IP upload limit, which is a separate rule from the workspace's room.
      const ip = `192.0.2.${61 + n}`;
      for (const sample of SAMPLES) {
        const res = await samplesRoute.POST(request("/x", { ip, cookie, body: { sample: sample.id } }), params({ lender }));
        expect(res.status, `${lender} ${sample.id}: ${JSON.stringify(await res.clone().json())}`).toBe(201);
      }
      const started = await pullsRoute.POST(request("/x", { ip, cookie, body: {} }), params({ lender }));
      expect(started.status).toBe(201);
      const pullId = (await started.json()).pull.id as string;
      let run: unknown = null;
      for (let i = 0; i < 20 && !run; i++) {
        const res = await pullAdvanceRoute.POST(request("/x", { ip, cookie, body: { flaky: 0 } }), params({ pullId }));
        expect(res.status).toBe(200);
        run = (await res.json()).run;
      }
      expect(run).not.toBeNull();
    }

    const [used] = await collections(t.db)
      .runs.aggregate<{ files: number; rows: number }>([
        { $match: { workspaceId: cookie } },
        { $group: { _id: null, files: { $sum: 1 }, rows: { $sum: "$totalRows" } } },
      ])
      .toArray();
    expect(used!.files).toBe(3 * (SAMPLES.length + 1));
    expect(used!.files).toBeLessThanOrEqual(WORKSPACE_LIMITS.files);
    expect(used!.rows).toBeLessThanOrEqual(WORKSPACE_LIMITS.rows);
  }, 120_000);
});
