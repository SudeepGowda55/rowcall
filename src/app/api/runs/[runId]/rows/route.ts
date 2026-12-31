import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { collections } from "@/db/collections.ts";
import { findRun } from "@/engine/runs.ts";
import { handle, parseId } from "@/server/http.ts";
import { presentOutcome } from "@/server/present.ts";

const query = z.object({
  outcome: z.enum(["added", "updated", "unchanged", "held", "duplicate"]).optional(),
  after: z.coerce.number().int().min(0).default(0),
  limit: z.coerce.number().int().min(1).max(200).default(50),
});

/** What happened to each row, in file order. ?outcome=held lists the rows held back, with reasons and raw cells (masked). */
export async function GET(req: NextRequest, { params }: { params: Promise<{ runId: string }> }) {
  return handle(req, async ({ db, workspace }) => {
    const runId = parseId((await params).runId, "run");
    const run = await findRun(db, workspace.id, runId);
    const q = query.parse(Object.fromEntries(req.nextUrl.searchParams));
    const filter = { workspaceId: workspace.id, runId: run._id, rowNumber: { $gt: q.after }, ...(q.outcome ? { outcome: q.outcome } : {}) };
    const rows = await collections(db).outcomes.find(filter).sort({ rowNumber: 1 }).limit(q.limit).toArray();
    return NextResponse.json({ rows: rows.map(presentOutcome), next: rows.length === q.limit ? rows.at(-1)!.rowNumber : null });
  });
}
