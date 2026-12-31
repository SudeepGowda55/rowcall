import { NextResponse, type NextRequest } from "next/server";
import { collections } from "@/db/collections.ts";
import { findLender } from "@/engine/runs.ts";
import { handle, parseLender } from "@/server/http.ts";
import { presentRun } from "@/server/present.ts";

/** The visitor's runs, newest first. ?lender= narrows to one lender. */
export async function GET(req: NextRequest) {
  return handle(req, async ({ db, workspace }) => {
    const c = collections(db);
    const slug = req.nextUrl.searchParams.get("lender");
    const lenders = await c.lenders.find({ workspaceId: workspace.id }).toArray();
    const filter: Record<string, unknown> = { workspaceId: workspace.id };
    if (slug) filter.lenderId = (await findLender(db, workspace.id, parseLender(slug)))._id;
    const runs = await c.runs.find(filter).sort({ createdAt: -1 }).limit(50).toArray();
    return NextResponse.json({
      runs: runs.map((r) => presentRun(r, lenders.find((l) => l._id.equals(r.lenderId))!)),
    });
  });
}
