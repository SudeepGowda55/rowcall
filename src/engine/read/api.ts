import { apiPageSchema, type ApiPage } from "./json.ts";

/** The answer to one page request. Kept minimal so tests and the in-app mock can supply it without a network. */
export interface PageResponse {
  status: number;
  retryAfter: string | null;
  body: unknown;
}

export type FetchPage = (page: number) => Promise<PageResponse>;

export interface PullOptions {
  fetchPage: FetchPage;
  /** First page to ask for: 1 for a new pull, or the page after the last good one when resuming. */
  startPage: number;
  /** Total pages if already known from an earlier call. */
  totalPages: number | null;
  budgetMs: number;
  maxAttempts?: number;
  baseDelayMs?: number;
  maxDelayMs?: number;
  sleep?: (ms: number) => Promise<void>;
  now?: () => number;
  random?: () => number;
}

export interface PullStep {
  pages: ApiPage[];
  /** The page to ask for next time. */
  nextPage: number;
  totalPages: number | null;
  done: boolean;
  retries: number;
  /** Why the pull paused before finishing, in plain words. */
  pausedBecause: string | null;
}

const RETRYABLE = new Set([408, 429, 500, 502, 503, 504]);

/** Reads Retry-After as seconds or an HTTP date. */
export function retryAfterMs(header: string | null, now: number): number | null {
  if (!header) return null;
  const seconds = Number(header);
  if (Number.isFinite(seconds) && seconds >= 0) return seconds * 1000;
  const at = Date.parse(header);
  return Number.isNaN(at) ? null : Math.max(0, at - now);
}

/**
 * Pulls pages in order within a time budget. A failed page is retried with exponential backoff and jitter,
 * waiting at least as long as Retry-After asks. When the budget or the attempts run out, it stops and reports
 * the page to resume from; pages already returned are never asked for again.
 */
export async function pullPages(options: PullOptions): Promise<PullStep> {
  const {
    fetchPage,
    budgetMs,
    maxAttempts = 5,
    baseDelayMs = 200,
    maxDelayMs = 5_000,
    sleep = (ms) => new Promise((r) => setTimeout(r, ms)),
    now = Date.now,
    random = Math.random,
  } = options;
  const started = now();
  const pages: ApiPage[] = [];
  let page = options.startPage;
  let totalPages = options.totalPages;
  let retries = 0;

  while (totalPages === null || page <= totalPages) {
    let attempt = 0;
    let got: ApiPage | null = null;
    while (got === null) {
      attempt += 1;
      let response: PageResponse;
      try {
        response = await fetchPage(page);
      } catch {
        response = { status: 0, retryAfter: null, body: null };
      }
      if (response.status === 200) {
        const parsed = apiPageSchema.safeParse(response.body);
        if (!parsed.success || parsed.data.page !== page) {
          return { pages, nextPage: page, totalPages, done: false, retries, pausedBecause: `page ${page} came back in an unexpected shape` };
        }
        got = parsed.data;
        break;
      }
      if (response.status !== 0 && !RETRYABLE.has(response.status)) {
        return { pages, nextPage: page, totalPages, done: false, retries, pausedBecause: `the lender answered ${response.status} for page ${page}` };
      }
      if (attempt >= maxAttempts) {
        return { pages, nextPage: page, totalPages, done: false, retries, pausedBecause: `page ${page} failed ${attempt} times in a row` };
      }
      const backoff = Math.min(maxDelayMs, baseDelayMs * 2 ** (attempt - 1)) * (0.5 + random() / 2);
      const asked = retryAfterMs(response.retryAfter, now());
      const wait = Math.min(maxDelayMs * 2, Math.max(backoff, asked ?? 0));
      if (now() - started + wait > budgetMs) {
        return { pages, nextPage: page, totalPages, done: false, retries, pausedBecause: "ran out of time while waiting to retry" };
      }
      retries += 1;
      await sleep(wait);
    }
    pages.push(got);
    totalPages = got.totalPages;
    page += 1;
    if (page <= totalPages && now() - started > budgetMs) {
      return { pages, nextPage: page, totalPages, done: false, retries, pausedBecause: "ran out of time" };
    }
  }
  return { pages, nextPage: page, totalPages, done: true, retries, pausedBecause: null };
}
