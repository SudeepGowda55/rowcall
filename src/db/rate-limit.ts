import { createHash } from "node:crypto";
import type { Db } from "mongodb";
import { collections } from "./collections.ts";

export interface RateRule {
  action: string;
  limit: number;
  windowMs: number;
}

export const RATE_RULES = {
  upload: { action: "upload", limit: 30, windowMs: 10 * 60_000 },
  advance: { action: "advance", limit: 600, windowMs: 10 * 60_000 },
} satisfies Record<string, RateRule>;

/** IPs are stored only as a salted hash. */
function ipKey(ip: string): string {
  return createHash("sha256").update(`rowcall:${ip}`).digest("base64url").slice(0, 22);
}

/**
 * Counts one hit in a fixed window kept in MongoDB, so the limit holds across serverless instances.
 * Returns how many seconds to wait when the limit is reached.
 */
export async function hitRateLimit(db: Db, ip: string, rule: RateRule, now = Date.now()): Promise<{ ok: true } | { ok: false; retryAfterSeconds: number }> {
  const windowStart = Math.floor(now / rule.windowMs) * rule.windowMs;
  const id = `${rule.action}:${ipKey(ip)}:${windowStart}`;
  const doc = await collections(db).rateLimits.findOneAndUpdate(
    { _id: id },
    { $inc: { count: 1 }, $setOnInsert: { expiresAt: new Date(windowStart + rule.windowMs * 2) } },
    { upsert: true, returnDocument: "after" },
  );
  if (doc && doc.count > rule.limit) {
    return { ok: false, retryAfterSeconds: Math.ceil((windowStart + rule.windowMs - now) / 1000) };
  }
  return { ok: true };
}
