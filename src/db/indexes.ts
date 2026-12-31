import type { Db } from "mongodb";
import { collections } from "./collections.ts";

/** Creates every index the app relies on. Safe to run again: MongoDB skips indexes that already exist. */
export async function ensureIndexes(db: Db): Promise<void> {
  const c = collections(db);
  const ttl = { expireAfterSeconds: 0 };
  await Promise.all([
    c.workspaces.createIndex({ expiresAt: 1 }, ttl),

    c.lenders.createIndex({ workspaceId: 1, slug: 1 }, { unique: true }),
    c.lenders.createIndex({ expiresAt: 1 }, ttl),

    // A format version is written once and never edited: the unique index stops two writers taking one number.
    c.formats.createIndex({ workspaceId: 1, lenderId: 1, version: -1 }, { unique: true }),
    c.formats.createIndex({ expiresAt: 1 }, ttl),

    c.files.createIndex({ workspaceId: 1, lenderId: 1, sha256: 1 }),
    c.files.createIndex({ expiresAt: 1 }, ttl),

    c.runs.createIndex({ workspaceId: 1, lenderId: 1, createdAt: -1 }),
    c.runs.createIndex({ workspaceId: 1, lenderId: 1, sha256: 1 }),
    c.runs.createIndex({ expiresAt: 1 }, ttl),

    // Raw rows are staged once per file and row; a retried staging step cannot add a second copy.
    c.stagedRows.createIndex({ workspaceId: 1, fileId: 1, rowNumber: 1 }, { unique: true }),
    c.stagedRows.createIndex({ workspaceId: 1, fileId: 1, seq: 1 }, { unique: true }),
    c.stagedRows.createIndex({ expiresAt: 1 }, ttl),

    // One outcome per row per run: a second write of the same row fails instead of counting it twice.
    c.outcomes.createIndex({ workspaceId: 1, runId: 1, rowNumber: 1 }, { unique: true }),
    c.outcomes.createIndex({ workspaceId: 1, runId: 1, outcome: 1, rowNumber: 1 }),
    c.outcomes.createIndex({ expiresAt: 1 }, ttl),

    c.accounts.createIndex({ workspaceId: 1, lenderId: 1, accountRef: 1 }, { unique: true }),
    c.accounts.createIndex({ expiresAt: 1 }, ttl),

    c.accountChanges.createIndex({ workspaceId: 1, runId: 1, rowNumber: 1 }, { unique: true }),
    c.accountChanges.createIndex({ workspaceId: 1, lenderId: 1, accountRef: 1, at: -1 }),
    c.accountChanges.createIndex({ expiresAt: 1 }, ttl),

    c.pulls.createIndex({ workspaceId: 1, lenderId: 1, createdAt: -1 }),
    c.pulls.createIndex({ expiresAt: 1 }, ttl),
    c.pullPages.createIndex({ workspaceId: 1, pullId: 1, page: 1 }, { unique: true }),
    c.pullPages.createIndex({ expiresAt: 1 }, ttl),

    c.rateLimits.createIndex({ expiresAt: 1 }, ttl),
  ]);
}
