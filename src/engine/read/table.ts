import { isKnownHeader } from "../match/headers.ts";
import { normalizeHeader } from "../match/headers.ts";
import { FileRejected, MAX_ROWS, type RawRow } from "./types.ts";

const HEADER_SEARCH_ROWS = 30;
const TOTAL_LABEL = /^(grand\s+)?totals?\b|^sum\b|^المجموع|^الاجمالي|^اجمالي|^trailer\b/;

function nonEmpty(cells: readonly string[]): number {
  return cells.filter((c) => c.trim() !== "").length;
}

function isNumberLike(cell: string): boolean {
  return /^[\s\-+()\d.,٠-٩]+$/.test(cell.trim()) && /\d|[٠-٩]/.test(cell);
}

/**
 * Finds the header row by what it says rather than where it is: the row among the first thirty with
 * the most cells that are known column names, or failing that the first wide row of plain text labels.
 */
export function findHeaderRow(rows: readonly RawRow[]): number {
  const limit = Math.min(rows.length, HEADER_SEARCH_ROWS);
  let bestIndex = -1;
  let bestHits = 0;
  for (let i = 0; i < limit; i++) {
    const cells = rows[i]!.cells;
    if (nonEmpty(cells) < 3) continue;
    const hits = cells.filter((c) => c.trim() !== "" && isKnownHeader(c)).length;
    if (hits > bestHits) {
      bestHits = hits;
      bestIndex = i;
    }
  }
  if (bestHits >= 2) return bestIndex;

  const widest = Math.max(0, ...rows.slice(0, limit).map((r) => nonEmpty(r.cells)));
  for (let i = 0; i < limit; i++) {
    const cells = rows[i]!.cells;
    const filled = cells.filter((c) => c.trim() !== "");
    const next = rows[i + 1];
    if (
      filled.length >= Math.max(3, widest * 0.6) &&
      filled.every((c) => !isNumberLike(c)) &&
      next !== undefined &&
      nonEmpty(next.cells) >= filled.length * 0.5
    ) {
      return i;
    }
  }
  throw new FileRejected("no_header", "Could not find a header row in the first 30 rows.");
}

export interface Table {
  titleRows: number;
  headerRowNumber: number;
  headers: string[];
  rows: RawRow[];
  trailer: RawRow | null;
}

/** Splits raw rows into title rows, header, data rows and an optional totals row at the bottom. */
export function toTable(allRows: readonly RawRow[]): Table {
  const rows = allRows.filter((r) => nonEmpty(r.cells) > 0);
  if (rows.length === 0) throw new FileRejected("empty", "The file has no rows.");
  const headerIndex = findHeaderRow(rows);
  const headerRow = rows[headerIndex]!;
  let width = headerRow.cells.length;
  while (width > 0 && headerRow.cells[width - 1]!.trim() === "") width -= 1;
  const headers = headerRow.cells.slice(0, width).map((h, i) => (h.trim() === "" ? `Column ${i + 1}` : h.trim()));

  let data = rows.slice(headerIndex + 1).map((r) => ({
    rowNumber: r.rowNumber,
    cells: Array.from({ length: width }, (_, i) => r.cells[i] ?? ""),
  }));

  // A repeated header row inside the data (some exports page their output) is dropped.
  const headerKey = headers.map(normalizeHeader).join("|");
  data = data.filter((r) => r.cells.map((c) => normalizeHeader(c)).join("|") !== headerKey);

  let trailer: RawRow | null = null;
  const last = data[data.length - 1];
  if (last && last.cells.some((c) => TOTAL_LABEL.test(normalizeHeader(c)))) {
    trailer = last;
    data = data.slice(0, -1);
  }
  if (data.length > MAX_ROWS) {
    throw new FileRejected("too_many_rows", `The file has ${data.length} rows; the limit is ${MAX_ROWS}.`);
  }
  return { titleRows: headerIndex, headerRowNumber: headerRow.rowNumber, headers, rows: data, trailer };
}
