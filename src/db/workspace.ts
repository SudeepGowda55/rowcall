import { randomBytes } from "node:crypto";
import { ObjectId, type Db } from "mongodb";
import { z } from "zod";
import { LENDERS } from "../samples/accounts.ts";
import { collections, type LenderDoc } from "./collections.ts";

export const WORKSPACE_TTL_MS = 24 * 60 * 60 * 1000;
/** 24 random bytes, base64url: exactly 32 characters. */
const workspaceIdSchema = z.string().regex(/^[A-Za-z0-9_-]{32}$/);

export function isWorkspaceId(value: unknown): value is string {
  return workspaceIdSchema.safeParse(value).success;
}

export interface Workspace {
  id: string;
  expiresAt: Date;
  created: boolean;
}

/** Finds the visitor's workspace from its cookie value, or null when it is unknown, made up or expired. */
export async function findWorkspace(db: Db, cookieValue: string | undefined, now = new Date()): Promise<Workspace | null> {
  if (!isWorkspaceId(cookieValue)) return null;
  const found = await collections(db).workspaces.findOne({ _id: cookieValue, expiresAt: { $gt: now } });
  return found ? { id: found._id, expiresAt: found.expiresAt, created: false } : null;
}

/**
 * Finds the visitor's workspace, or makes a new one with the three synthetic lenders.
 * An unknown or expired id is never adopted: a fresh random id is issued instead.
 */
export async function resolveWorkspace(db: Db, cookieValue: string | undefined, now = new Date()): Promise<Workspace> {
  return (await findWorkspace(db, cookieValue, now)) ?? createWorkspace(db, now);
}

export async function createWorkspace(db: Db, now = new Date()): Promise<Workspace> {
  const c = collections(db);
  const id = randomBytes(24).toString("base64url");
  const expiresAt = new Date(now.getTime() + WORKSPACE_TTL_MS);
  await c.workspaces.insertOne({ _id: id, createdAt: now, expiresAt });
  const lenders: LenderDoc[] = LENDERS.map((l) => ({
    _id: new ObjectId(),
    workspaceId: id,
    slug: l.slug,
    name: l.name,
    usualHourUtc: l.usualHourUtc,
    loadingRunId: null,
    createdAt: now,
    expiresAt,
  }));
  await c.lenders.insertMany(lenders);
  return { id, expiresAt, created: true };
}
