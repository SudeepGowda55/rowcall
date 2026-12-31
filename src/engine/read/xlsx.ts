import { readSheet } from "read-excel-file/node";
import { FileRejected, MAX_ROWS, type RawRow } from "./types.ts";
import { checkedWorkbook } from "./zip.ts";

/**
 * Reads the first sheet. Numbers come back exactly as written in the file (never through a float),
 * and date cells become YYYY-MM-DD. The zip is checked first, so a small file that unpacks huge is refused
 * before the reader sees it.
 */
export async function readXlsx(bytes: Uint8Array): Promise<RawRow[]> {
  const workbook = checkedWorkbook(bytes);
  let data: Array<Array<string | boolean | Date | null>>;
  try {
    const input = Buffer.from(workbook.buffer, workbook.byteOffset, workbook.byteLength);
    data = (await readSheet(input, { parseNumber: (s: string) => s })) as Array<
      Array<string | boolean | Date | null>
    >;
  } catch {
    throw new FileRejected("unreadable", "The file could not be read as an Excel workbook.");
  }
  if (data.length > MAX_ROWS + 100) {
    throw new FileRejected("too_many_rows", `The sheet has ${data.length} rows; the limit is ${MAX_ROWS}.`);
  }
  return data.map((row, i) => ({ rowNumber: i + 1, cells: row.map(cellToText) }));
}

function cellToText(value: string | boolean | Date | null): string {
  if (value === null || value === undefined) return "";
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? "" : value.toISOString().slice(0, 10);
  if (typeof value === "boolean") return value ? "TRUE" : "FALSE";
  // A text cell such as "9.71501E+11" stays as written: expanding it would invent digits.
  return String(value);
}

