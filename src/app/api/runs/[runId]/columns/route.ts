import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { RATE_RULES } from "@/db/rate-limit.ts";
import { settleColumns } from "@/engine/runs.ts";
import { handle, jsonBody, parseId } from "@/server/http.ts";
import { fieldSchema, runView } from "@/server/views.ts";

const body = z
  .object({
    columns: z
      .array(z.object({ position: z.number().int().min(0).max(500), field: fieldSchema.nullable() }).strict())
      .min(1)
      .max(500),
  })
  .strict();

/** Settle the columns the engine was unsure about: give each one a field, or null to keep it aside. */
export async function POST(req: NextRequest, { params }: { params: Promise<{ runId: string }> }) {
  return handle(
    req,
    async (ctx) => {
      const runId = parseId((await params).runId, "run");
      const { columns } = await jsonBody(req, body);
      const answers = Object.fromEntries(columns.map((c) => [c.position, c.field]));
      await settleColumns(ctx.db, ctx.workspace.id, runId, answers);
      return NextResponse.json({ run: await runView(ctx, runId) });
    },
    { rateLimit: RATE_RULES.columns },
  );
}
