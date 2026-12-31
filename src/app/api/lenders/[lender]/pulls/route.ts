import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { RATE_RULES } from "@/db/rate-limit.ts";
import { startPull } from "@/engine/pull.ts";
import { DEMO_SEED } from "@/samples/catalog.ts";
import { handle, jsonBody, parseLender } from "@/server/http.ts";
import { presentPull } from "@/server/present.ts";

const body = z.object({ seed: z.number().int().min(1).max(1_000_000).optional() }).strict();

/** Start pulling the lender's accounts from its (mock) paged API. Advance it with POST /api/pulls/:id/advance. */
export async function POST(req: NextRequest, { params }: { params: Promise<{ lender: string }> }) {
  return handle(
    req,
    async ({ db, workspace }) => {
      const lender = parseLender((await params).lender);
      const { seed } = await jsonBody(req, body);
      const pull = await startPull(db, { workspaceId: workspace.id, expiresAt: workspace.expiresAt, lenderSlug: lender, seed: seed ?? DEMO_SEED });
      return NextResponse.json({ pull: presentPull(pull) }, { status: 201 });
    },
    { rateLimit: RATE_RULES.upload },
  );
}
