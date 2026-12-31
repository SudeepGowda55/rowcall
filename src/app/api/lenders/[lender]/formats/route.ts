import { NextResponse, type NextRequest } from "next/server";
import { collections } from "@/db/collections.ts";
import { findLender } from "@/engine/runs.ts";
import { handle, parseLender } from "@/server/http.ts";
import { presentFormat } from "@/server/present.ts";

/** Every accepted format version for the lender, newest first. Versions are never edited. */
export async function GET(req: NextRequest, { params }: { params: Promise<{ lender: string }> }) {
  return handle(req, async ({ db, workspace }) => {
    const lender = await findLender(db, workspace.id, parseLender((await params).lender));
    const formats = await collections(db).formats.find({ workspaceId: workspace.id, lenderId: lender._id }).sort({ version: -1 }).limit(50).toArray();
    return NextResponse.json({ formats: formats.map(presentFormat) });
  });
}
