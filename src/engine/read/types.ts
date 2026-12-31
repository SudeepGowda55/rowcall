export type SourceKind = "csv" | "xlsx" | "json";

export const MAX_FILE_BYTES = 4 * 1024 * 1024;
export const MAX_ROWS = 50_000;

/** A data row as read, before any field is interpreted. `rowNumber` is the line or sheet row in the file. */
export interface RawRow {
  rowNumber: number;
  cells: string[];
}

export interface ReadResult {
  kind: SourceKind;
  encoding: "utf-8" | "windows-1256" | null;
  hadBom: boolean;
  delimiter: string | null;
  /** Non-empty rows above the header, such as a report title. */
  titleRows: number;
  headerRowNumber: number;
  headers: string[];
  rows: RawRow[];
  /** A totals row the lender put at the bottom, kept aside from the data. */
  trailer: RawRow | null;
  /** A total given by the source outside the rows, such as an API's summary field. */
  declaredOutstanding: string | null;
}

/** Raised for files that break a hard limit or cannot be read at all. Maps to a 4xx response. */
export class FileRejected extends Error {
  readonly code: "too_large" | "too_many_rows" | "unreadable" | "no_header" | "empty";
  constructor(code: FileRejected["code"], message: string) {
    super(message);
    this.name = "FileRejected";
    this.code = code;
  }
}
