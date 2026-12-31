import { NextResponse, type NextRequest } from "next/server";
import { lenderHealth } from "@/engine/health.ts";
import { handle } from "@/server/http.ts";

/** The visitor's three synthetic lenders with their health. */
export async function GET(req: NextRequest) {
  return handle(req, async ({ db, workspace }) => {
    const lenders = await lenderHealth(db, workspace.id);
    return NextResponse.json({ workspace: { expiresAt: workspace.expiresAt }, lenders });
  });
}
