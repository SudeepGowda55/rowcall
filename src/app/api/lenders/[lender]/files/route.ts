import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { RATE_RULES } from "@/db/rate-limit.ts";
import { MAX_FILE_BYTES } from "@/engine/read/types.ts";
import { intakeFile } from "@/engine/runs.ts";
import { handle, HttpError, parseLender, readCapped } from "@/server/http.ts";
import { runView } from "@/server/views.ts";

export const maxDuration = 30;

const fileName = z
  .string()
  .trim()
  .min(1)
  .max(200)
  .transform((n) => n.replace(/[\\/\u0000-\u001f]/g, "_"));

/**
 * Upload a lender file: multipart form-data with a "file" field, or the raw bytes as the body with ?name=.
 * Nothing is loaded yet; the response says whether the file is ready, waiting for a person, or stopped.
 */
export async function POST(req: NextRequest, { params }: { params: Promise<{ lender: string }> }) {
  return handle(
    req,
    async (ctx) => {
      const lender = parseLender((await params).lender);
      const contentType = req.headers.get("content-type") ?? "";
      let bytes: Uint8Array;
      let name: string;
      if (contentType.startsWith("multipart/form-data")) {
        const body = await readCapped(req, MAX_FILE_BYTES + 64 * 1024);
        const form = await new Request(req.url, { method: "POST", headers: { "content-type": contentType }, body: body as BodyInit }).formData();
        const file = form.get("file");
        if (!(file instanceof File)) throw new HttpError(400, "bad_request", 'Send the file in a form field called "file".');
        if (file.size > MAX_FILE_BYTES) throw new HttpError(413, "too_large", "The file is larger than 4 MB.");
        bytes = new Uint8Array(await file.arrayBuffer());
        name = fileName.parse(file.name || "upload");
      } else {
        bytes = await readCapped(req, MAX_FILE_BYTES);
        name = fileName.parse(req.nextUrl.searchParams.get("name") ?? "upload");
      }
      if (bytes.byteLength === 0) throw new HttpError(400, "empty", "The file is empty.");
      const { run, sameFile } = await intakeFile(ctx.db, {
        workspaceId: ctx.workspace.id,
        expiresAt: ctx.workspace.expiresAt,
        lenderSlug: lender,
        fileName: name,
        bytes,
      });
      return NextResponse.json({ sameFile, run: await runView(ctx, run._id) }, { status: sameFile ? 200 : 201 });
    },
    { rateLimit: RATE_RULES.upload },
  );
}
