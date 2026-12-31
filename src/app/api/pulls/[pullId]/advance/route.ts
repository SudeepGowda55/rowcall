import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { collections } from "@/db/collections.ts";
import { RATE_RULES } from "@/db/rate-limit.ts";
import { advancePull } from "@/engine/pull.ts";
import { mockLenderPage } from "@/samples/mock-lender.ts";
import type { LenderSlug } from "@/samples/accounts.ts";
import { SAMPLE_PACING } from "@/samples/pacing.ts";
import { handle, HttpError, jsonBody, parseId } from "@/server/http.ts";
import { presentPull } from "@/server/present.ts";
import { runView } from "@/server/views.ts";

export const maxDuration = 30;

const body = z
  .object({
    budgetMs: z.number().int().min(100).max(20_000).default(8_000),
    /** Share of page requests the mock lender fails with 429 or 500. */
    flaky: z.number().min(0).max(0.9).default(0.25),
  })
  .strict();

/**
 * Pull more pages from the lender's mock API. Failed pages are retried with backoff; when the budget runs out
 * the pull pauses and the next call resumes from the last good page. When all pages are in, they become a run.
 */
export async function POST(req: NextRequest, { params }: { params: Promise<{ pullId: string }> }) {
  return handle(
    req,
    async (ctx) => {
      const pullId = parseId((await params).pullId, "pull");
      const input = await jsonBody(req, body);
      const pull = await collections(ctx.db).pulls.findOne({ workspaceId: ctx.workspace.id, _id: pullId });
      if (!pull) throw new HttpError(404, "not_found", "No such pull.");
      const lender = (await collections(ctx.db).lenders.findOne({ workspaceId: ctx.workspace.id, _id: pull.lenderId }))!;
      // The mock lender lives inside this app, so it is called in-process with the same answers its HTTP route gives.
      const fetchPage = async (page: number) => mockLenderPage(lender.slug as LenderSlug, { page, seed: pull.seed, flaky: input.flaky });
      const result = await advancePull(ctx.db, {
        workspaceId: ctx.workspace.id,
        pullId,
        budgetMs: input.budgetMs,
        fetchPage,
        lenderSlug: lender.slug,
        batchSize: SAMPLE_PACING.batchSize,
      });
      return NextResponse.json({ pull: presentPull(result.pull), run: result.run ? await runView(ctx, result.run._id) : null });
    },
    { rateLimit: RATE_RULES.advance },
  );
}
