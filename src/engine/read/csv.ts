import { parse } from "csv-parse/sync";
import { FileRejected, MAX_ROWS, type RawRow } from "./types.ts";

export interface DecodedText {
  text: string;
  encoding: "utf-8" | "windows-1256";
  hadBom: boolean;
}

/** UTF-8 if the bytes are valid UTF-8 (with or without a BOM), otherwise Windows-1256, the usual Arabic Excel export. */
export function decodeText(bytes: Uint8Array): DecodedText {
  const hadBom = bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf;
  const body = hadBom ? bytes.subarray(3) : bytes;
  try {
    return { text: new TextDecoder("utf-8", { fatal: true }).decode(body), encoding: "utf-8", hadBom };
  } catch {
    return { text: new TextDecoder("windows-1256").decode(body), encoding: "windows-1256", hadBom: false };
  }
}

const CANDIDATES = [",", ";", "\t", "|"] as const;

/** Counts a character on one line, ignoring anything inside double quotes. */
function countOutsideQuotes(line: string, ch: string): number {
  let count = 0;
  let quoted = false;
  for (const c of line) {
    if (c === '"') quoted = !quoted;
    else if (c === ch && !quoted) count += 1;
  }
  return count;
}

/**
 * Picks the delimiter that splits the first lines most consistently into the most columns.
 * Title lines above the header usually have none, so lines without the character are skipped.
 */
export function detectDelimiter(text: string): string {
  const lines = text.split(/\r\n|\n|\r/).filter((l) => l.trim() !== "").slice(0, 40);
  let best: string = ",";
  let bestScore = -1;
  for (const d of CANDIDATES) {
    const counts = lines.map((l) => countOutsideQuotes(l, d)).filter((c) => c > 0);
    if (counts.length === 0) continue;
    const freq = new Map<number, number>();
    for (const c of counts) freq.set(c, (freq.get(c) ?? 0) + 1);
    const [mode, modeCount] = [...freq.entries()].sort((a, b) => b[1] - a[1] || b[0] - a[0])[0]!;
    const score = (modeCount / lines.length) * Math.log2(mode + 1);
    if (score > bestScore) {
      bestScore = score;
      best = d;
    }
  }
  return best;
}

export interface CsvRead extends DecodedText {
  delimiter: string;
  rows: RawRow[];
}

export function readCsv(bytes: Uint8Array): CsvRead {
  const decoded = decodeText(bytes);
  // Checked before parsing: a cheap line count bounds the work.
  let lineCount = 0;
  for (let i = 0; i < decoded.text.length; i++) if (decoded.text.charCodeAt(i) === 10) lineCount += 1;
  if (lineCount > MAX_ROWS + 100) {
    throw new FileRejected("too_many_rows", `The file has about ${lineCount} lines; the limit is ${MAX_ROWS} rows.`);
  }
  const delimiter = detectDelimiter(decoded.text);
  let records: Array<{ record: string[]; info: { lines: number } }>;
  try {
    records = parse(decoded.text, {
      delimiter,
      relax_column_count: true,
      relax_quotes: true,
      skip_empty_lines: false,
      info: true,
    }) as unknown as Array<{ record: string[]; info: { lines: number } }>;
  } catch (error) {
    const reason = error instanceof Error ? error.message.split(":")[0] : "parse error";
    throw new FileRejected("unreadable", `The file could not be read as CSV (${reason}).`);
  }
  const rows = records.map((r) => ({ rowNumber: r.info.lines, cells: r.record }));
  return { ...decoded, delimiter, rows };
}
