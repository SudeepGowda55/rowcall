import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { RATE_RULES } from "@/db/rate-limit.ts";
import { intakeFile } from "@/engine/runs.ts";
import { buildSample } from "@/samples/catalog.ts";
import { SAMPLE_PACING } from "@/samples/pacing.ts";
import { handle, HttpError, jsonBody, parseLender } from "@/server/http.ts";
import { runView } from "@/server/views.ts";

export const maxDuration = 30;

const body = z.object({ sample: z.string().min(1).max(40) }).strict();

/** Send one of the prepared synthetic files, as if the lender had uploaded it. Small batches, so progress is visible (see pacing.ts). */
export async function POST(req: NextRequest, { params }: { params: Promise<{ lender: string }> }) {
  return handle(
    req,
    async (ctx) => {
      const lender = parseLender((await params).lender);
      const { sample } = await jsonBody(req, body);
      const file = buildSample(lender, sample);
      if (!file) throw new HttpError(404, "not_found", "No such sample file.");
      const { run, sameFile } = await intakeFile(ctx.db, {
        workspaceId: ctx.workspace.id,
        expiresAt: ctx.workspace.expiresAt,
        lenderSlug: lender,
        fileName: file.name,
        bytes: file.bytes,
        batchSize: SAMPLE_PACING.batchSize,
      });
      return NextResponse.json({ sameFile, run: await runView(ctx, run._id) }, { status: sameFile ? 200 : 201 });
    },
    { rateLimit: RATE_RULES.upload },
  );
}
