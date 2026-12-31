import { NextRequest } from "next/server";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { WORKSPACE_COOKIE } from "../src/server/http.ts";
import * as pullsRoute from "../src/app/api/lenders/[lender]/pulls/route.ts";
import * as pullAdvanceRoute from "../src/app/api/pulls/[pullId]/advance/route.ts";
import * as catalogRoute from "../src/app/api/samples/route.ts";
import { startTestDb, type TestDb } from "./helpers/mongo.ts";

let t: TestDb;
beforeAll(async () => {
  t = await startTestDb("rowcall_pull_route");
  process.env.MONGODB_URI = t.uri;
  process.env.MONGODB_DB = "rowcall_pull_route";
}, 180_000);
afterAll(async () => {
  const cached = (globalThis as { __rowcallMongo?: { client: { close: () => Promise<void> } } }).__rowcallMongo;
  await cached?.client.close();
  await t?.stop();
});

const params = <T extends Record<string, string>>(p: T) => ({ params: Promise.resolve(p) });
function request(cookie: string | undefined, body?: unknown) {
  const headers: Record<string, string> = { "x-forwarded-for": "192.0.2.90", "content-type": "application/json" };
  if (cookie) headers.cookie = `${WORKSPACE_COOKIE}=${cookie}`;
  return new NextRequest("http://rowcall.test/x", { method: body === undefined ? "GET" : "POST", headers, body: body === undefined ? undefined : JSON.stringify(body) });
}

interface Answer {
  page: number;
  status: number;
  retryAfter: string | null;
}

describe("pull advance route", () => {
  it("lists every page request of the call with the status the lender gave", async () => {
    const res = await catalogRoute.GET(request(undefined));
    const cookie = /rowcall_ws=([^;]+)/.exec(res.headers.get("set-cookie") ?? "")![1]!;
    const started = await pullsRoute.POST(request(cookie, {}), params({ lender: "alder" }));
    const pullId = (await started.json()).pull.id as string;

    const answers: Answer[] = [];
    let retries = 0;
    let run: unknown = null;
    for (let i = 0; i < 60 && !run; i++) {
      const body = await (await pullAdvanceRoute.POST(request(cookie, { flaky: 0.6, budgetMs: 1500 }), params({ pullId }))).json();
      answers.push(...(body.requests as Answer[]));
      retries = body.pull.retries;
      run = body.run;
    }
    expect(run).not.toBeNull();
    const failed = answers.filter((a) => a.status !== 200);
    expect(failed.length).toBeGreaterThan(0);
    expect(failed.every((a) => a.status === 429 || a.status === 500)).toBe(true);
    expect(failed.filter((a) => a.status === 429).every((a) => a.retryAfter === "1")).toBe(true);
    // A failure is retried in the same call or asked for again by the next one, so every page ends with one good answer.
    const good = answers.filter((a) => a.status === 200).map((a) => a.page);
    expect(good).toEqual([...new Set(good)].sort((a, b) => a - b));
    expect(retries).toBeLessThanOrEqual(failed.length);
  }, 120_000);
});
