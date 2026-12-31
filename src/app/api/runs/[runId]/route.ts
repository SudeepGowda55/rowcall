import { NextResponse, type NextRequest } from "next/server";
import { handle, parseId } from "@/server/http.ts";
import { runView } from "@/server/views.ts";

export async function GET(req: NextRequest, { params }: { params: Promise<{ runId: string }> }) {
  return handle(req, async (ctx) => {
    const runId = parseId((await params).runId, "run");
    return NextResponse.json({ run: await runView(ctx, runId) });
  });
}
