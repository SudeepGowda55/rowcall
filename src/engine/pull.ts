import { ObjectId, type Db } from "mongodb";
import { collections, type PullDoc, type RunDoc } from "../db/collections.ts";
import { pullPages, type FetchPage } from "./read/api.ts";
import { Conflict, NotFound } from "./errors.ts";
import { assertRoomFor } from "./limits.ts";
import { findLender, intakeFile } from "./runs.ts";

export async function startPull(
  db: Db,
  input: { workspaceId: string; expiresAt: Date; lenderSlug: string; seed: number; now?: Date },
): Promise<PullDoc> {
  const lender = await findLender(db, input.workspaceId, input.lenderSlug);
  // The pulled pages become a file at the end, so a full workspace is refused before any page is fetched.
  await assertRoomFor(db, input.workspaceId, null);
  const now = input.now ?? new Date();
  const pull: PullDoc = {
    _id: new ObjectId(),
    workspaceId: input.workspaceId,
    lenderId: lender._id,
    seed: input.seed,
    variant: "api-pages",
    nextPage: 1,
    totalPages: null,
    status: "pulling",
    retries: 0,
    pausedBecause: null,
    runId: null,
    createdAt: now,
    updatedAt: now,
    expiresAt: input.expiresAt,
  };
  await collections(db).pulls.insertOne(pull);
  return pull;
}

/**
 * Pulls pages within the time budget and stores each good page. A later call resumes from the page after
 * the last good one. When every page is in, the pages become a file and go through the normal intake.
 */
export async function advancePull(
  db: Db,
  input: { workspaceId: string; pullId: ObjectId; budgetMs: number; fetchPage: FetchPage; lenderSlug: string; batchSize?: number },
): Promise<{ pull: PullDoc; run: RunDoc | null }> {
  const c = collections(db);
  let pull = await c.pulls.findOne({ workspaceId: input.workspaceId, _id: input.pullId });
  if (!pull) throw new NotFound("No such pull.");
  if (pull.status === "pulling") {
    const step = await pullPages({ fetchPage: input.fetchPage, startPage: pull.nextPage, totalPages: pull.totalPages, budgetMs: input.budgetMs });
    for (const page of step.pages) {
      await c.pullPages.updateOne(
        { workspaceId: input.workspaceId, pullId: pull._id, page: page.page },
        { $setOnInsert: { _id: new ObjectId(), workspaceId: input.workspaceId, pullId: pull._id, page: page.page, data: page, expiresAt: pull.expiresAt } },
        { upsert: true },
      );
    }
    pull = (await c.pulls.findOneAndUpdate(
      { _id: pull._id, workspaceId: input.workspaceId },
      {
        $max: { nextPage: step.nextPage },
        $inc: { retries: step.retries },
        $set: { totalPages: step.totalPages, pausedBecause: step.pausedBecause, updatedAt: new Date() },
      },
      { returnDocument: "after" },
    ))!;
  }

  if (pull.totalPages !== null && pull.nextPage > pull.totalPages && pull.runId === null) {
    const pages = await c.pullPages.find({ workspaceId: input.workspaceId, pullId: pull._id }).sort({ page: 1 }).toArray();
    if (pages.length !== pull.totalPages) throw new Conflict(`Only ${pages.length} of ${pull.totalPages} pages are stored.`);
    const bytes = new TextEncoder().encode(JSON.stringify({ source: "mock lender API (synthetic)", pages: pages.map((p) => p.data) }));
    const lender = await c.lenders.findOne({ workspaceId: input.workspaceId, _id: pull.lenderId });
    const { run } = await intakeFile(db, {
      workspaceId: input.workspaceId,
      expiresAt: pull.expiresAt,
      lenderSlug: lender!.slug,
      fileName: `${lender!.slug}-api-pull.json`,
      bytes,
      batchSize: input.batchSize,
    });
    pull = (await c.pulls.findOneAndUpdate(
      { _id: pull._id, workspaceId: input.workspaceId },
      { $set: { status: "done", runId: run._id, pausedBecause: null, updatedAt: new Date() } },
      { returnDocument: "after" },
    ))!;
    return { pull, run };
  }
  const run = pull.runId ? await c.runs.findOne({ workspaceId: input.workspaceId, _id: pull.runId }) : null;
  return { pull, run };
}
