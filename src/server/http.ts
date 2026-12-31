import { ObjectId, type Db, type MongoClient } from "mongodb";
import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { getDb } from "../db/client.ts";
import { hitRateLimit, RATE_RULES, type RateRule } from "../db/rate-limit.ts";
import { createWorkspace, findWorkspace, type Workspace } from "../db/workspace.ts";
import { Conflict, Invalid, NotFound, WorkspaceFull } from "../engine/errors.ts";
import { FileRejected } from "../engine/read/types.ts";

export const WORKSPACE_COOKIE = "rowcall_ws";

export interface Ctx {
  req: NextRequest;
  db: Db;
  client: MongoClient;
  workspace: Workspace;
}

export class HttpError extends Error {
  readonly status: number;
  readonly code: string;
  readonly headers: Record<string, string>;
  constructor(status: number, code: string, message: string, headers: Record<string, string> = {}) {
    super(message);
    this.status = status;
    this.code = code;
    this.headers = headers;
  }
}

export function clientIp(req: NextRequest): string {
  const forwarded = req.headers.get("x-forwarded-for");
  if (forwarded) return forwarded.split(",")[0]!.trim();
  return req.headers.get("x-real-ip") ?? "local";
}

function errorResponse(error: unknown): NextResponse {
  const body = (status: number, code: string, message: string, headers: Record<string, string> = {}) =>
    NextResponse.json({ error: { code, message } }, { status, headers });
  if (error instanceof HttpError) return body(error.status, error.code, error.message, error.headers);
  if (error instanceof NotFound) return body(404, "not_found", error.message);
  if (error instanceof Conflict) return body(409, "conflict", error.message);
  if (error instanceof WorkspaceFull) return body(409, "workspace_full", error.message);
  if (error instanceof Invalid) return body(422, "invalid", error.message);
  if (error instanceof FileRejected) return body(error.code === "too_large" ? 413 : 422, error.code, error.message);
  if (error instanceof z.ZodError) {
    const issue = error.issues[0];
    const where = issue && issue.path.length > 0 ? `${issue.path.join(".")}: ` : "";
    return body(400, "bad_request", `${where}${issue?.message ?? "the request is not valid"}`);
  }
  // Only the error's name and message are logged: never request bodies or row values.
  console.error("rowcall api error:", error instanceof Error ? `${error.name}: ${error.message}` : "unknown error");
  return body(500, "server_error", "Something went wrong on our side.");
}

async function limit(db: Db, req: NextRequest, rule: RateRule, sentence: (minutes: number) => string): Promise<void> {
  const limited = await hitRateLimit(db, clientIp(req), rule);
  if (!limited.ok) {
    throw new HttpError(429, "rate_limited", sentence(Math.max(1, Math.ceil(limited.retryAfterSeconds / 60))), {
      "retry-after": String(limited.retryAfterSeconds),
    });
  }
}

const minutes = (n: number) => `${n} ${n === 1 ? "minute" : "minutes"}`;

/**
 * Wraps a route: applies an optional per-IP rate limit, finds the visitor's workspace from its httpOnly
 * cookie or makes a new one (new ones are rate-limited per IP too), and turns known errors into clean 4xx responses.
 */
export async function handle(
  req: NextRequest,
  fn: (ctx: Ctx) => Promise<NextResponse>,
  options: { rateLimit?: RateRule } = {},
): Promise<NextResponse> {
  try {
    const { db, client } = await getDb().catch((error: unknown) => {
      console.error("rowcall database error:", error instanceof Error ? `${error.name}: ${error.message}` : "unknown error");
      throw new HttpError(503, "database_unreachable", "The database cannot be reached right now. Please try again in a minute.", { "retry-after": "60" });
    });
    if (options.rateLimit) {
      await limit(db, req, options.rateLimit, (n) => `Too many requests from this address; try again in ${minutes(n)}.`);
    }
    let workspace = await findWorkspace(db, req.cookies.get(WORKSPACE_COOKIE)?.value);
    if (!workspace) {
      await limit(db, req, RATE_RULES.workspace, (n) => `Too many new workspaces from this address; try again in ${minutes(n)}.`);
      workspace = await createWorkspace(db);
    }
    const res = await fn({ req, db, client, workspace });
    if (workspace.created) {
      res.cookies.set(WORKSPACE_COOKIE, workspace.id, {
        httpOnly: true,
        sameSite: "lax",
        secure: process.env.NODE_ENV === "production",
        path: "/",
        expires: workspace.expiresAt,
      });
    }
    res.headers.set("cache-control", "no-store");
    return res;
  } catch (error) {
    return errorResponse(error);
  }
}

const objectId = z.string().regex(/^[a-f0-9]{24}$/i, "not a valid id");

export function parseId(value: string, what: string): ObjectId {
  const r = objectId.safeParse(value);
  if (!r.success) throw new HttpError(400, "bad_id", `That is not a valid ${what} id.`);
  return new ObjectId(r.data);
}

export const lenderSlug = z.enum(["alder", "birch", "cedar"], { message: "no such lender" });

export function parseLender(value: string): "alder" | "birch" | "cedar" {
  const r = lenderSlug.safeParse(value);
  if (!r.success) throw new HttpError(404, "not_found", "No such lender.");
  return r.data;
}

/** Reads a JSON body with a size cap and validates it. An empty body counts as {}. */
export async function jsonBody<T>(req: NextRequest, schema: z.ZodType<T>, maxBytes = 16_384): Promise<T> {
  const bytes = await readCapped(req, maxBytes);
  let data: unknown = {};
  if (bytes.byteLength > 0) {
    try {
      data = JSON.parse(new TextDecoder().decode(bytes));
    } catch {
      throw new HttpError(400, "bad_json", "The body is not valid JSON.");
    }
  }
  return schema.parse(data);
}

/** Reads the request body, refusing anything larger than maxBytes before it is all in memory. */
export async function readCapped(req: NextRequest, maxBytes: number): Promise<Uint8Array> {
  const declared = Number(req.headers.get("content-length") ?? "0");
  if (declared > maxBytes) throw new HttpError(413, "too_large", "The request body is too large.");
  if (!req.body) return new Uint8Array();
  const reader = req.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) {
      await reader.cancel();
      throw new HttpError(413, "too_large", "The request body is too large.");
    }
    chunks.push(value);
  }
  const out = new Uint8Array(total);
  let at = 0;
  for (const c of chunks) {
    out.set(c, at);
    at += c.byteLength;
  }
  return out;
}
