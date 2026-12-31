import type { Db } from "mongodb";
import { collections, type ReconcileResult, type RunDoc } from "../db/collections.ts";
import type { Outcome } from "./rows.ts";
import { formatFils } from "./values/money.ts";

interface Group {
  _id: Outcome;
  rows: number;
  fils: number;
  withoutAmount: number;
}

/**
 * Checks that every row and every fils in the file is accounted for. Counts and sums come from MongoDB
 * aggregations over the stored outcomes and staged rows, not from the loader's running totals, so the
 * check does not trust the code it is checking.
 */
export async function reconcileRun(db: Db, run: RunDoc): Promise<ReconcileResult> {
  const c = collections(db);
  const groups = await c.outcomes
    .aggregate<Group>([
      { $match: { workspaceId: run.workspaceId, runId: run._id } },
      {
        $group: {
          _id: "$outcome",
          rows: { $sum: 1 },
          fils: { $sum: { $ifNull: ["$amountFils", 0] } },
          withoutAmount: { $sum: { $cond: [{ $eq: [{ $ifNull: ["$amountFils", null] }, null] }, 1, 0] } },
        },
      },
    ])
    .toArray();
  const [stagedAgg] = await c.stagedRows
    .aggregate<{ staged: number }>([{ $match: { workspaceId: run.workspaceId, fileId: run.fileId } }, { $count: "staged" }])
    .toArray();

  const g = (o: Outcome) => groups.find((x) => x._id === o) ?? { rows: 0, fils: 0, withoutAmount: 0 };
  const added = g("added");
  const updated = g("updated");
  const unchanged = g("unchanged");
  const held = g("held");
  const duplicate = g("duplicate");

  const accountedFor = added.rows + updated.rows + unchanged.rows + held.rows + duplicate.rows;
  const rows = {
    inFile: run.totalRows,
    staged: stagedAgg?.staged ?? 0,
    added: added.rows,
    updated: updated.rows,
    unchanged: unchanged.rows,
    heldBack: held.rows,
    duplicates: duplicate.rows,
    accountedFor,
    difference: run.totalRows - accountedFor,
  };

  const loaded = added.fils + updated.fils + unchanged.fils;
  const fileTotal = run.fileTotal?.fils ?? 0;
  const money = {
    source: run.fileTotal?.source ?? ("rows" as const),
    fileTotal,
    loaded,
    heldBack: held.fils,
    duplicates: duplicate.fils,
    difference: fileTotal - (loaded + held.fils + duplicate.fils),
    heldWithoutAmount: held.withoutAmount,
  };

  const countsAgree =
    run.counts.added === rows.added &&
    run.counts.updated === rows.updated &&
    run.counts.unchanged === rows.unchanged &&
    run.counts.held === rows.heldBack &&
    run.counts.duplicate === rows.duplicates;

  const addsUp = rows.difference === 0 && rows.staged === rows.inFile && money.difference === 0 && run.fileTotal !== null;
  return { addsUp, rows, money, countsAgree, sentence: sentence(rows, money, addsUp), at: new Date() };
}

function sentence(rows: ReconcileResult["rows"], money: ReconcileResult["money"], addsUp: boolean): string {
  if (addsUp) {
    return `All ${rows.inFile} rows are accounted for and the ${formatFils(money.fileTotal)} total matches to the fils.`;
  }
  const parts: string[] = [];
  if (rows.difference !== 0) {
    parts.push(`${Math.abs(rows.difference)} ${Math.abs(rows.difference) === 1 ? "row is" : "rows are"} ${rows.difference > 0 ? "missing" : "counted twice"}`);
  }
  if (money.difference !== 0) {
    const why = money.heldWithoutAmount > 0 ? `; ${money.heldWithoutAmount} held-back ${money.heldWithoutAmount === 1 ? "row has" : "rows have"} no readable amount` : "";
    parts.push(`the money is ${formatFils(Math.abs(money.difference))} ${money.difference > 0 ? "short" : "over"} against the file's ${money.source === "rows" ? "own rows" : "stated total"}${why}`);
  }
  if (rows.staged !== rows.inFile) parts.push(`${rows.staged} of ${rows.inFile} rows were staged`);
  return `Does not add up: ${parts.join(", and ") || "the file has no outstanding column to total"}.`;
}
