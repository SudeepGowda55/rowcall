import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { RATE_RULES } from "@/db/rate-limit.ts";
import { decideRun } from "@/engine/runs.ts";
import { handle, jsonBody, parseId } from "@/server/http.ts";
import { runView } from "@/server/views.ts";

const body = z.object({ action: z.enum(["accept", "convert", "reject"]) }).strict();

/**
 * Decide on a run stopped by a risky change: accept it as the lender's new format, convert this file
 * to the old meaning, or reject it.
 */
export async function POST(req: NextRequest, { params }: { params: Promise<{ runId: string }> }) {
  return handle(
    req,
    async (ctx) => {
      const runId = parseId((await params).runId, "run");
      const { action } = await jsonBody(req, body);
      await decideRun(ctx.db, ctx.workspace.id, runId, action);
      return NextResponse.json({ run: await runView(ctx, runId) });
    },
    { rateLimit: RATE_RULES.decision },
  );
}
