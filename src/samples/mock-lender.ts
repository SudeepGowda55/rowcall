import type { PageResponse } from "../engine/read/api.ts";
import type { LenderSlug } from "./accounts.ts";
import { generateVariantFile } from "./generator.ts";

const cache = new Map<string, Array<{ page: number; totalPages: number; accounts: unknown[]; totalOutstanding?: string }>>();

function pagesFor(lender: LenderSlug, seed: number) {
  const key = `${lender}:${seed}`;
  let pages = cache.get(key);
  if (!pages) {
    const file = generateVariantFile({ lender, variant: "api-pages", seed });
    pages = (JSON.parse(new TextDecoder().decode(file.bytes)) as { pages: NonNullable<typeof pages> }).pages;
    if (cache.size > 12) cache.delete(cache.keys().next().value!);
    cache.set(key, pages);
  }
  return pages;
}

/**
 * A lender's paged accounts API, inside this app, serving synthetic data. It fails on purpose:
 * with probability `flaky` a request gets 429 (with Retry-After) or 500.
 */
export function mockLenderPage(
  lender: LenderSlug,
  input: { page: number; seed: number; flaky: number },
  random: () => number = Math.random,
): PageResponse {
  if (random() < input.flaky) {
    return random() < 0.5
      ? { status: 429, retryAfter: "1", body: { error: "slow down" } }
      : { status: 500, retryAfter: null, body: { error: "upstream timeout" } };
  }
  const pages = pagesFor(lender, input.seed);
  const page = pages[input.page - 1];
  if (!page) return { status: 404, retryAfter: null, body: { error: "no such page" } };
  return { status: 200, retryAfter: null, body: page };
}
