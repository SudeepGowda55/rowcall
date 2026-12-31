import { NextResponse, type NextRequest } from "next/server";
import { SAMPLES } from "@/samples/catalog.ts";
import { handle } from "@/server/http.ts";

/** The prepared synthetic files that can be sent for any lender. */
export async function GET(req: NextRequest) {
  return handle(req, async () => NextResponse.json({ samples: SAMPLES.map(({ id, title, description }) => ({ id, title, description })) }));
}
