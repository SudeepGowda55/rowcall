import type { Db } from "mongodb";
import { collections } from "../db/collections.ts";
import { WorkspaceFull } from "./errors.ts";

/**
 * How much one visitor's workspace may hold, so a shared demo database stays small. Files and rows of
 * every run that was not rejected count; a rejected file loaded nothing and frees its place.
 * Every prepared sample for all three lenders, plus each lender's API pull, fits in one workspace.
 */
export const WORKSPACE_LIMITS = { files: 40, rows: 40_000 } as const;

const count = (n: number) => n.toLocaleString("en-US");

/** Files and rows the workspace holds now, from its runs. */
export async function workspaceUse(db: Db, workspaceId: string): Promise<{ files: number; rows: number }> {
  const [used] = await collections(db)
    .runs.aggregate<{ files: number; rows: number }>([
      { $match: { workspaceId, status: { $ne: "rejected" } } },
      { $group: { _id: null, files: { $sum: 1 }, rows: { $sum: "$totalRows" } } },
    ])
    .toArray();
  return { files: used?.files ?? 0, rows: used?.rows ?? 0 };
}

/**
 * Refuses one more file, of `rows` rows (null: not known yet), when it would take the workspace past a limit.
 * Two uploads at the same moment can both pass and go one file over; the per-IP upload limit keeps that small.
 */
export async function assertRoomFor(db: Db, workspaceId: string, rows: number | null): Promise<void> {
  const used = await workspaceUse(db, workspaceId);
  if (used.files >= WORKSPACE_LIMITS.files) {
    throw new WorkspaceFull(
      `This workspace already holds ${WORKSPACE_LIMITS.files} files, the most it can keep. It is cleared 24 hours after it was made.`,
    );
  }
  if (rows !== null && used.rows + rows > WORKSPACE_LIMITS.rows) {
    throw new WorkspaceFull(
      `This file has ${count(rows)} rows and the workspace already holds ${count(used.rows)}, which would pass its limit of ${count(WORKSPACE_LIMITS.rows)} rows.`,
    );
  }
}
