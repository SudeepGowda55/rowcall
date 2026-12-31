import { randomUUID } from "node:crypto";
import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { RATE_RULES } from "@/db/rate-limit.ts";
import { advanceRun } from "@/engine/load.ts";
import { handle, jsonBody, parseId } from "@/server/http.ts";
import { leaseMs, runView } from "@/server/views.ts";

export const maxDuration = 30;

const body = z
  .object({
    /** How long this call may work before it returns. */
    budgetMs: z.number().int().min(50).max(20_000).default(8_000),
    /** "Pull the plug": abort the transaction of the first batch of this call and walk away, like a crashed worker. */
    pullPlug: z.boolean().default(false),
  })
  .strict();

/** Do as many batches as fit the time budget, then return. Anyone may call again; it picks up where it stopped. */
export async function POST(req: NextRequest, { params }: { params: Promise<{ runId: string }> }) {
  return handle(
    req,
    async (ctx) => {
      const runId = parseId((await params).runId, "run");
      const input = await jsonBody(req, body);
      const result = await advanceRun(ctx.client, ctx.db, {
        workspaceId: ctx.workspace.id,
        runId,
        workerId: randomUUID(),
        budgetMs: input.budgetMs,
        leaseMs: leaseMs(),
        pullPlugAtBatch: input.pullPlug ? 1 : undefined,
      });
      const status = result.busy && result.batchesThisCall === 0 && !result.done ? 409 : 200;
      const headers: Record<string, string> = result.busy ? { "retry-after": String(Math.ceil(result.busy.retryAfterMs / 1000)) } : {};
      return NextResponse.json({ advance: result, run: await runView(ctx, runId) }, { status, headers });
    },
    { rateLimit: RATE_RULES.advance },
  );
}
