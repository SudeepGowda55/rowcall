import { readCsv } from "./csv.ts";
import { readJson } from "./json.ts";
import { toTable } from "./table.ts";
import { FileRejected, MAX_FILE_BYTES, type ReadResult, type SourceKind } from "./types.ts";
import { readXlsx } from "./xlsx.ts";

export * from "./types.ts";

export function detectKind(bytes: Uint8Array): SourceKind {
  if (bytes[0] === 0x50 && bytes[1] === 0x4b && bytes[2] === 0x03 && bytes[3] === 0x04) return "xlsx";
  let i = bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf ? 3 : 0;
  while (i < bytes.length && (bytes[i] === 0x20 || bytes[i] === 0x0a || bytes[i] === 0x0d || bytes[i] === 0x09)) i++;
  return bytes[i] === 0x7b ? "json" : "csv";
}

/** Reads a CSV, Excel or pulled-API file into a header and raw text rows. Size is checked before anything is parsed. */
export async function readFile(bytes: Uint8Array): Promise<ReadResult> {
  if (bytes.byteLength > MAX_FILE_BYTES) {
    throw new FileRejected("too_large", "The file is larger than 4 MB.");
  }
  if (bytes.byteLength === 0) throw new FileRejected("empty", "The file is empty.");
  const kind = detectKind(bytes);

  if (kind === "xlsx") {
    const table = toTable(await readXlsx(bytes));
    return { kind, encoding: null, hadBom: false, delimiter: null, declaredOutstanding: null, ...table };
  }
  if (kind === "json") {
    const json = readJson(bytes);
    const table = toTable(json.rows);
    return { kind, encoding: "utf-8", hadBom: false, delimiter: null, declaredOutstanding: json.declaredOutstanding, ...table };
  }
  const csv = readCsv(bytes);
  const table = toTable(csv.rows);
  return {
    kind,
    encoding: csv.encoding,
    hadBom: csv.hadBom,
    delimiter: csv.delimiter,
    declaredOutstanding: null,
    ...table,
  };
}
