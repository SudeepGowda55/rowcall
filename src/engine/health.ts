import type { Db } from "mongodb";
import { collections, type LenderDoc } from "../db/collections.ts";

export interface LenderHealth {
  lender: string;
  name: string;
  lastFile: { name: string; status: string; at: Date } | null;
  /** Against the lender's usual arrival hour, with two hours' grace. */
  arrival: "on time" | "late" | "not due yet" | "no file yet";
  usualHourUtc: number;
  files: number;
  rowsInFiles: number;
  heldBackShare: number | null;
  formatChangesNoticed: number;
  riskyChangesStopped: number;
  rowsPerSecond: number | null;
  personWaitSeconds: number;
}

const GRACE_HOURS = 2;

interface Totals {
  files: number;
  rows: number;
  held: number;
  processed: number;
  loadMs: number;
  waitedMs: number;
  changes: number;
  risky: number;
}

/** Per-lender health, all from aggregations over the runs collection. */
export async function lenderHealth(db: Db, workspaceId: string, now = new Date()): Promise<LenderHealth[]> {
  const c = collections(db);
  const lenders = await c.lenders.find({ workspaceId }).sort({ slug: 1 }).toArray();
  const totals = await c.runs
    .aggregate<Totals & { _id: unknown }>([
      { $match: { workspaceId } },
      {
        $group: {
          _id: "$lenderId",
          files: { $sum: 1 },
          rows: { $sum: { $cond: [{ $in: ["$status", ["closed", "does_not_add_up"]] }, "$totalRows", 0] } },
          held: { $sum: { $cond: [{ $in: ["$status", ["closed", "does_not_add_up"]] }, "$counts.held", 0] } },
          processed: { $sum: "$checkpoint" },
          loadMs: { $sum: "$timings.loadMs" },
          waitedMs: { $sum: "$timings.waitedMs" },
          changes: { $sum: { $size: "$changes" } },
          risky: { $sum: { $size: { $filter: { input: "$changes", as: "ch", cond: "$$ch.risky" } } } },
        },
      },
    ])
    .toArray();
  const last = await c.runs
    .aggregate<{ _id: unknown; name: string; status: string; at: Date }>([
      { $match: { workspaceId } },
      { $sort: { createdAt: -1 } },
      { $group: { _id: "$lenderId", name: { $first: "$fileName" }, status: { $first: "$status" }, at: { $first: "$createdAt" } } },
    ])
    .toArray();

  return lenders.map((l) => {
    const t = totals.find((x) => String(x._id) === String(l._id));
    const lf = last.find((x) => String(x._id) === String(l._id));
    return {
      lender: l.slug,
      name: l.name,
      lastFile: lf ? { name: lf.name, status: lf.status, at: lf.at } : null,
      arrival: arrival(l, lf?.at ?? null, now),
      usualHourUtc: l.usualHourUtc,
      files: t?.files ?? 0,
      rowsInFiles: t?.rows ?? 0,
      heldBackShare: t && t.rows > 0 ? Math.round((t.held / t.rows) * 10_000) / 10_000 : null,
      formatChangesNoticed: t?.changes ?? 0,
      riskyChangesStopped: t?.risky ?? 0,
      rowsPerSecond: t && t.loadMs > 0 ? Math.round((t.processed / t.loadMs) * 1000) : null,
      personWaitSeconds: Math.round((t?.waitedMs ?? 0) / 1000),
    };
  });
}

function arrival(lender: LenderDoc, lastAt: Date | null, now: Date): LenderHealth["arrival"] {
  const dueToday = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), lender.usualHourUtc + GRACE_HOURS));
  const startOfDay = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  if (lastAt && lastAt >= startOfDay) return lastAt <= dueToday ? "on time" : "late";
  if (!lastAt && now < dueToday) return "no file yet";
  return now > dueToday ? "late" : "not due yet";
}
