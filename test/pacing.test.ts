import { NextRequest } from "next/server";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { RATE_RULES } from "../src/db/rate-limit.ts";
import { WORKSPACE_COOKIE } from "../src/server/http.ts";
import * as pullsRoute from "../src/app/api/lenders/[lender]/pulls/route.ts";
import * as samplesRoute from "../src/app/api/lenders/[lender]/samples/route.ts";
import * as pullAdvanceRoute from "../src/app/api/pulls/[pullId]/advance/route.ts";
import * as advanceRoute from "../src/app/api/runs/[runId]/advance/route.ts";
import * as catalogRoute from "../src/app/api/samples/route.ts";
import { startTestDb, type TestDb } from "./helpers/mongo.ts";

// Values unlike the real ones, to show the routes take their pacing from this one file.
vi.mock("../src/samples/pacing.ts", () => ({ SAMPLE_PACING: { batchSize: 7, advanceBudgetMs: 400 } }));

let t: TestDb;
beforeAll(async () => {
  t = await startTestDb("rowcall_pacing");
  process.env.MONGODB_URI = t.uri;
  process.env.MONGODB_DB = "rowcall_pacing";
}, 180_000);
afterAll(async () => {
  const cached = (globalThis as { __rowcallMongo?: { client: { close: () => Promise<void> } } }).__rowcallMongo;
  await cached?.client.close();
  await t?.stop();
});

const ip = "192.0.2.80";
const params = <T extends Record<string, string>>(p: T) => ({ params: Promise.resolve(p) });
function request(cookie: string | undefined, body?: unknown) {
  const headers: Record<string, string> = { "x-forwarded-for": ip, "content-type": "application/json" };
  if (cookie) headers.cookie = `${WORKSPACE_COOKIE}=${cookie}`;
  return new NextRequest("http://rowcall.test/x", { method: body === undefined ? "GET" : "POST", headers, body: body === undefined ? undefined : JSON.stringify(body) });
}

async function visitor() {
  const res = await catalogRoute.GET(request(undefined));
  return /rowcall_ws=([^;]+)/.exec(res.headers.get("set-cookie") ?? "")![1]!;
}

describe("pacing of the prepared samples", () => {
  it("loads a prepared sample and an API pull in batches of the configured size", async () => {
    const cookie = await visitor();
    const sample = await samplesRoute.POST(request(cookie, { sample: "first-file" }), params({ lender: "alder" }));
    expect((await sample.json()).run.batchSize).toBe(7);

    const started = await pullsRoute.POST(request(cookie, {}), params({ lender: "birch" }));
    const pullId = (await started.json()).pull.id as string;
    let run: { batchSize: number } | null = null;
    for (let i = 0; i < 20 && !run; i++) {
      run = (await (await pullAdvanceRoute.POST(request(cookie, { flaky: 0 }), params({ pullId }))).json()).run;
    }
    expect(run?.batchSize).toBe(7);
  });

  it("uses a time budget the advance route accepts, with calls the rate limit allows", async () => {
    const { SAMPLE_PACING } = await vi.importActual<typeof import("../src/samples/pacing.ts")>("../src/samples/pacing.ts");
    const cookie = await visitor();
    const sample = await samplesRoute.POST(request(cookie, { sample: "big-file" }), params({ lender: "cedar" }));
    const runId = (await sample.json()).run.id as string;
    const res = await advanceRoute.POST(request(cookie, { budgetMs: SAMPLE_PACING.advanceBudgetMs }), params({ runId }));
    expect(res.status).toBe(200);
    expect((await res.json()).advance.batchesThisCall).toBeGreaterThan(0);

    // Calling back to back for the whole rate window must stay under the advance limit.
    const callsPerWindow = RATE_RULES.advance.windowMs / SAMPLE_PACING.advanceBudgetMs;
    expect(callsPerWindow).toBeLessThanOrEqual(RATE_RULES.advance.limit);
  });
});
