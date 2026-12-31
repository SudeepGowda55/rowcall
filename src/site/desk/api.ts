import type { presentAccount, presentChange, presentFormat, presentOutcome, presentPull, presentRun } from "@/server/present.ts";
import type { LenderHealth } from "@/engine/health.ts";

/** What a server value looks like after JSON: dates become strings. */
type Json<T> = T extends Date
  ? string
  : T extends Array<infer U>
    ? Array<Json<U>>
    : T extends object
      ? { [K in keyof T]: Json<T[K]> }
      : T;

export type RunView = Json<ReturnType<typeof presentRun>>;
export type RowView = Json<ReturnType<typeof presentOutcome>>;
export type AccountView = Json<ReturnType<typeof presentAccount>>;
export type ChangeView = Json<ReturnType<typeof presentChange>>;
export type FormatView = Json<ReturnType<typeof presentFormat>>;
export type PullView = Json<ReturnType<typeof presentPull>>;
export type HealthView = Json<LenderHealth>;
export type AdvanceView = {
  status: RunView["status"];
  checkpoint: number;
  totalRows: number;
  batchesThisCall: number;
  busy: { reason: string; retryAfterMs: number } | null;
  stoppedMidBatch: boolean;
  done: boolean;
};
export type PageRequest = { page: number; status: number; retryAfter: string | null };

export type ApiResult<T> =
  | { ok: true; status: number; data: T }
  | { ok: false; status: number; code: string; message: string; retryAfterS: number | null; data: Partial<T> | null };

/**
 * The visitor's workspace is made by the first request that arrives without its cookie. So the first request
 * goes alone, and every other request waits until it has come back (and the browser has stored the cookie).
 */
let first: Promise<unknown> | null = null;

async function send<T>(path: string, init: RequestInit): Promise<ApiResult<T>> {
  let res: Response;
  try {
    res = await fetch(path, { ...init, credentials: "same-origin", cache: "no-store" });
  } catch {
    return { ok: false, status: 0, code: "offline", message: "Could not reach Row Call. Check your connection and try again.", retryAfterS: null, data: null };
  }
  let body: unknown = null;
  try {
    body = await res.json();
  } catch {
    body = null;
  }
  const retry = Number(res.headers.get("retry-after"));
  const retryAfterS = Number.isFinite(retry) && res.headers.has("retry-after") ? retry : null;
  if (res.ok) return { ok: true, status: res.status, data: body as T };
  const error = (body as { error?: { code?: string; message?: string } } | null)?.error;
  return {
    ok: false,
    status: res.status,
    code: error?.code ?? (res.status === 409 ? "busy" : "error"),
    message: error?.message ?? plainStatus(res.status),
    retryAfterS,
    data: (body as Partial<T> | null) ?? null,
  };
}

function plainStatus(status: number): string {
  if (status === 429) return "Too many requests from this address for now. Wait a little and try again.";
  if (status >= 500) return "Something went wrong on our side. Try again in a moment.";
  return "That did not work.";
}

export async function request<T>(path: string, init: RequestInit = {}): Promise<ApiResult<T>> {
  if (!first) {
    const p = send<T>(path, init);
    first = p.then((r) => {
      // If the first request never reached the server, let the next one try to be first.
      if (r.status === 0) first = null;
    });
    return p;
  }
  await first;
  return send<T>(path, init);
}

export const get = <T>(path: string) => request<T>(path);
export const post = <T>(path: string, body: unknown = {}) =>
  request<T>(path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });

export function upload<T>(path: string, file: File) {
  const form = new FormData();
  form.append("file", file);
  return request<T>(path, { method: "POST", body: form });
}
