import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { mockLenderPage } from "@/samples/mock-lender.ts";
import { DEMO_SEED } from "@/samples/catalog.ts";
import { lenderSlug } from "@/server/http.ts";

const query = z.object({
  page: z.coerce.number().int().min(1).max(1000).default(1),
  seed: z.coerce.number().int().min(1).max(1_000_000).default(DEMO_SEED),
  flaky: z.coerce.number().min(0).max(0.9).default(0.25),
});

/**
 * A pretend lender's paged accounts API with synthetic data. It fails on purpose: some requests get 429 with
 * Retry-After, some get 500. No workspace and no database: it stands in for a system outside Row Call.
 */
export async function GET(req: NextRequest, { params }: { params: Promise<{ lender: string }> }) {
  const lender = lenderSlug.safeParse((await params).lender);
  if (!lender.success) return NextResponse.json({ error: { code: "not_found", message: "No such lender." } }, { status: 404 });
  const q = query.safeParse(Object.fromEntries(req.nextUrl.searchParams));
  if (!q.success) return NextResponse.json({ error: { code: "bad_request", message: "page, seed and flaky must be numbers in range." } }, { status: 400 });
  const res = mockLenderPage(lender.data, q.data);
  return NextResponse.json(res.body, {
    status: res.status,
    headers: { ...(res.retryAfter ? { "retry-after": res.retryAfter } : {}), "cache-control": "no-store" },
  });
}
