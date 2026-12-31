import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { collections } from "@/db/collections.ts";
import { RATE_RULES } from "@/db/rate-limit.ts";
import { FIELDS, type Field } from "@/engine/fields.ts";
import { fixHeldRow } from "@/engine/load.ts";
import { handle, HttpError, jsonBody, parseId } from "@/server/http.ts";
import { presentOutcome } from "@/server/present.ts";
import { runView } from "@/server/views.ts";

const cell = z.string().max(200);
const body = z
  .object({
    values: z
      .object(Object.fromEntries(FIELDS.map((f) => [f, cell.optional()])) as Record<Field, z.ZodOptional<typeof cell>>)
      .strict()
      .refine((v) => Object.keys(v).length > 0, "give at least one corrected value"),
  })
  .strict();

/** Fix a held-back row and send only that row through again. The run is reconciled again afterwards. */
export async function POST(req: NextRequest, { params }: { params: Promise<{ runId: string; rowNumber: string }> }) {
  return handle(
    req,
    async (ctx) => {
      const p = await params;
      const runId = parseId(p.runId, "run");
      const rowNumber = z.coerce.number().int().min(1).max(1_000_000).safeParse(p.rowNumber);
      if (!rowNumber.success) throw new HttpError(400, "bad_id", "That is not a valid row number.");
      const { values } = await jsonBody(req, body);
      const result = await fixHeldRow(ctx.client, ctx.db, { workspaceId: ctx.workspace.id, runId, rowNumber: rowNumber.data, values });
      if ("problems" in result) {
        const outcome = await collections(ctx.db).outcomes.findOne({ workspaceId: ctx.workspace.id, runId, rowNumber: rowNumber.data });
        return NextResponse.json(
          {
            error: { code: "still_held", message: `The row is still held back: ${result.problems.problems[0]!.reason}.` },
            row: outcome ? presentOutcome({ ...outcome, problems: result.problems.problems }) : null,
          },
          { status: 422 },
        );
      }
      return NextResponse.json({ row: presentOutcome(result.outcome), run: await runView(ctx, runId) });
    },
    { rateLimit: RATE_RULES.fix },
  );
}
