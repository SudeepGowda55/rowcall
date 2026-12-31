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

interface Corrections {
  fils: number;
  rows: number;
}

/**
 * Checks that every row and every fils in the file is accounted for. Counts and sums come from MongoDB
 * aggregations over the stored outcomes and staged rows, not from the loader's running totals, so the
 * check does not trust the code it is checking.
 *
 * Money: file total = loaded + held back + exact duplicates - corrections. A correction is how far a
 * person's fix moved a row's amount from what the file said; rows nobody fixed never count as one, so an
 * amount that changed any other way still shows up as a difference.
 */
export async function reconcileRun(db: Db, run: RunDoc): Promise<ReconcileResult> {
  const c = collections(db);
  const source = run.fileTotal?.source ?? "rows";
  // What the file said for a fixed row. An unreadable cell is not in a total summed from the rows (so it
  // said 0 there), but a trailer row or the lender's API stated it (so the fixed amount is what it said).
  const fileSaid = { $ifNull: ["$fileAmountFils", source === "rows" ? 0 : { $ifNull: ["$amountFils", 0] }] };
  const correction = { $subtract: [{ $ifNull: ["$amountFils", 0] }, fileSaid] };
  const [facets] = await c.outcomes
    .aggregate<{ byOutcome: Group[]; corrections: Corrections[] }>([
      { $match: { workspaceId: run.workspaceId, runId: run._id } },
      {
        $facet: {
          byOutcome: [
            {
              $group: {
                _id: "$outcome",
                rows: { $sum: 1 },
                fils: { $sum: { $ifNull: ["$amountFils", 0] } },
                withoutAmount: { $sum: { $cond: [{ $eq: [{ $ifNull: ["$amountFils", null] }, null] }, 1, 0] } },
              },
            },
          ],
          corrections: [
            { $match: { fixedCells: { $ne: null } } },
            { $project: { correction } },
            { $match: { correction: { $ne: 0 } } },
            { $group: { _id: null, fils: { $sum: "$correction" }, rows: { $sum: 1 } } },
          ],
        },
      },
    ])
    .toArray();
  const groups = facets?.byOutcome ?? [];
  const corrections = facets?.corrections[0] ?? { fils: 0, rows: 0 };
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
    source,
    fileTotal,
    loaded,
    heldBack: held.fils,
    duplicates: duplicate.fils,
    corrections: corrections.fils,
    correctedRows: corrections.rows,
    difference: fileTotal - (loaded + held.fils + duplicate.fils - corrections.fils),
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

function correctionClause(money: ReconcileResult["money"]): string {
  if (money.correctedRows === 0) return "";
  const n = money.correctedRows;
  return `; ${n} ${n === 1 ? "row was" : "rows were"} corrected by a person, changing the total by ${formatFils(money.corrections)}`;
}

function sentence(rows: ReconcileResult["rows"], money: ReconcileResult["money"], addsUp: boolean): string {
  if (addsUp) {
    return `All ${rows.inFile.toLocaleString("en-US")} rows are accounted for and the ${formatFils(money.fileTotal)} total matches to the fils${correctionClause(money)}.`;
  }
  const parts: string[] = [];
  if (rows.difference !== 0) {
    parts.push(`${Math.abs(rows.difference)} ${Math.abs(rows.difference) === 1 ? "row is" : "rows are"} ${rows.difference > 0 ? "missing" : "counted twice"}`);
  }
  if (money.difference !== 0) {
    const why = money.heldWithoutAmount > 0 ? `; ${money.heldWithoutAmount} held-back ${money.heldWithoutAmount === 1 ? "row has" : "rows have"} no readable amount, and fixing ${money.heldWithoutAmount === 1 ? "it" : "them"} checks the totals again` : "";
    parts.push(`the money is ${formatFils(Math.abs(money.difference))} ${money.difference > 0 ? "short" : "over"} against the file's ${money.source === "rows" ? "own rows" : "stated total"}${why}`);
  }
  if (rows.staged !== rows.inFile) parts.push(`${rows.staged} of ${rows.inFile} rows were staged`);
  return `Does not add up: ${parts.join(", and ") || "the file has no outstanding column to total"}${correctionClause(money)}.`;
}
