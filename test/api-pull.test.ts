import { createServer, type Server } from "node:http";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { pullPages, retryAfterMs, type FetchPage } from "../src/engine/read/api.ts";

const page = (n: number, total = 3) => ({ page: n, totalPages: total, accounts: [{ account_number: `A-${n}` }] });

function scripted(answers: Array<{ status: number; retryAfter?: string }>): { fetchPage: FetchPage; calls: number[] } {
  const calls: number[] = [];
  let i = 0;
  return {
    calls,
    fetchPage: async (n) => {
      calls.push(n);
      const a = answers[i++] ?? { status: 200 };
      return { status: a.status, retryAfter: a.retryAfter ?? null, body: a.status === 200 ? page(n) : { error: "busy" } };
    },
  };
}

describe("paged API pull", () => {
  it("retries 429 and 500 with backoff and honours Retry-After", async () => {
    const waits: number[] = [];
    const { fetchPage, calls } = scripted([{ status: 200 }, { status: 429, retryAfter: "2" }, { status: 500 }, { status: 200 }, { status: 200 }]);
    const r = await pullPages({ fetchPage, startPage: 1, totalPages: null, budgetMs: 60_000, sleep: async (ms) => void waits.push(ms), random: () => 0.5 });
    expect(r.done).toBe(true);
    expect(r.pages.map((p) => p.page)).toEqual([1, 2, 3]);
    expect(calls).toEqual([1, 2, 2, 2, 3]);
    expect(waits[0]).toBeGreaterThanOrEqual(2000);
    expect(waits[1]).toBeGreaterThan(0);
    expect(r.retries).toBe(2);
  });

  it("stops after too many failures and resumes from the last good page", async () => {
    const first = scripted([{ status: 200 }, { status: 500 }, { status: 500 }, { status: 500 }]);
    const r1 = await pullPages({ fetchPage: first.fetchPage, startPage: 1, totalPages: null, budgetMs: 60_000, maxAttempts: 3, sleep: async () => {} });
    expect(r1.done).toBe(false);
    expect(r1.pages.map((p) => p.page)).toEqual([1]);
    expect(r1.nextPage).toBe(2);
    expect(r1.pausedBecause).toContain("failed 3 times");

    const second = scripted([]);
    const r2 = await pullPages({ fetchPage: second.fetchPage, startPage: r1.nextPage, totalPages: r1.totalPages, budgetMs: 60_000, sleep: async () => {} });
    expect(second.calls).toEqual([2, 3]);
    expect(r2.done).toBe(true);
  });

  it("does not retry a client error", async () => {
    const { fetchPage, calls } = scripted([{ status: 404 }]);
    const r = await pullPages({ fetchPage, startPage: 1, totalPages: null, budgetMs: 60_000, sleep: async () => {} });
    expect(calls).toEqual([1]);
    expect(r.done).toBe(false);
  });

  it("reads Retry-After as seconds or a date", () => {
    expect(retryAfterMs("3", 0)).toBe(3000);
    expect(retryAfterMs(new Date(10_000).toUTCString(), 0)).toBe(10_000);
    expect(retryAfterMs(null, 0)).toBeNull();
  });

  describe("over real HTTP", () => {
    let server: Server;
    let base = "";
    let hits = 0;
    beforeAll(async () => {
      server = createServer((req, res) => {
        hits += 1;
        const n = Number(new URL(req.url ?? "/", "http://x").searchParams.get("page"));
        if (hits % 3 === 2) {
          res.writeHead(429, { "retry-after": "0" }).end("{}");
          return;
        }
        res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify(page(n, 4)));
      });
      await new Promise<void>((r) => server.listen(0, "127.0.0.1", () => r()));
      const address = server.address();
      base = typeof address === "object" && address ? `http://127.0.0.1:${address.port}` : "";
    });
    afterAll(() => new Promise<void>((r) => server.close(() => r())));

    it("pulls every page through a flaky server", async () => {
      const fetchPage: FetchPage = async (n) => {
        const res = await fetch(`${base}/accounts?page=${n}`);
        return { status: res.status, retryAfter: res.headers.get("retry-after"), body: await res.json() };
      };
      const r = await pullPages({ fetchPage, startPage: 1, totalPages: null, budgetMs: 10_000, baseDelayMs: 5 });
      expect(r.done).toBe(true);
      expect(r.pages.map((p) => p.page)).toEqual([1, 2, 3, 4]);
      expect(r.retries).toBeGreaterThan(0);
    });
  });
});
