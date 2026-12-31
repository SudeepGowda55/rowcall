import type { ObjectId } from "mongodb";
import { z } from "zod";
import { collections } from "../db/collections.ts";
import { FIELDS } from "../engine/fields.ts";
import { findRun } from "../engine/runs.ts";
import type { Ctx } from "./http.ts";
import { presentRun } from "./present.ts";

export const fieldSchema = z.enum(FIELDS);

/** Lease length for workers started by the API. A stopped worker's lease runs out after this long. */
export function leaseMs(): number {
  const n = Number(process.env.ROWCALL_LEASE_MS ?? "8000");
  return Number.isFinite(n) && n >= 1000 && n <= 120_000 ? n : 8000;
}

export async function runView(ctx: Ctx, runId: ObjectId) {
  const run = await findRun(ctx.db, ctx.workspace.id, runId);
  const lender = (await collections(ctx.db).lenders.findOne({ workspaceId: ctx.workspace.id, _id: run.lenderId }))!;
  return presentRun(run, lender);
}
