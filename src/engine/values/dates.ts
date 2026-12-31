import { hasArabicIndicDigits, toAsciiDigits } from "./text.ts";

/** How a file orders the parts of a slashed date such as 03/04/2026. */
export type DateOrder = "DMY" | "MDY";

export type DateResult =
  | { ok: true; iso: string; repairs: string[] }
  | { ok: false; reason: string; impossible: boolean };

const MONTHS: Record<string, number> = {
  jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, sept: 9, oct: 10, nov: 11, dec: 12,
};

const EXCEL_EPOCH_UTC = Date.UTC(1899, 11, 30);

export function daysInMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

function build(year: number, month: number, day: number, repairs: string[]): DateResult {
  if (year < 1900 || year > 2100) return { ok: false, reason: `the year ${year} is not possible`, impossible: true };
  if (month < 1 || month > 12) return { ok: false, reason: `there is no month ${month}`, impossible: true };
  const max = daysInMonth(year, month);
  if (day < 1 || day > max) {
    return { ok: false, reason: `day ${day} does not exist in that month`, impossible: true };
  }
  const iso = `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
  return { ok: true, iso, repairs };
}

/** Converts an Excel serial day number (days since 1899-12-30) to a date. */
export function excelSerialToIso(serial: number): string {
  const d = new Date(EXCEL_EPOCH_UTC + Math.round(serial) * 86_400_000);
  return d.toISOString().slice(0, 10);
}

/** Splits a slashed or dashed date into its three numbers, or null if it is not one. */
export function splitNumericDate(value: string): [number, number, number] | null {
  const m = /^(\d{1,4})[/\-.](\d{1,2})[/\-.](\d{1,4})$/.exec(value);
  if (!m) return null;
  return [Number(m[1]), Number(m[2]), Number(m[3])];
}

export function parseDate(raw: string, order: DateOrder = "DMY"): DateResult {
  const repairs: string[] = [];
  let s = raw.trim();
  if (s === "") return { ok: false, reason: "the date is empty", impossible: false };
  if (s !== raw) repairs.push("extra spaces removed");
  if (hasArabicIndicDigits(s)) repairs.push("Arabic-Indic digits converted");
  s = toAsciiDigits(s);
  // Drop a midnight time part that spreadsheets often add.
  s = s.replace(/[T ]00:00(:00(\.0+)?)?Z?$/, "");

  const iso = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(s);
  if (iso) return build(Number(iso[1]), Number(iso[2]), Number(iso[3]), repairs);

  const parts = splitNumericDate(s);
  if (parts) {
    const [a, b, c] = parts;
    if (String(parts[0]).length === 4 || s.split(/[/\-.]/)[0]!.length === 4) {
      return build(a, b, c, repairs);
    }
    let year = c;
    if (s.split(/[/\-.]/)[2]!.length === 2) {
      year = 2000 + c;
      repairs.push(`two-digit year read as ${year}`);
    } else if (s.split(/[/\-.]/)[2]!.length !== 4) {
      return { ok: false, reason: "the date is not readable", impossible: false };
    }
    return order === "DMY" ? build(year, b, a, repairs) : build(year, a, b, repairs);
  }

  const named = /^(\d{1,2})[\s\-]([A-Za-z]{3,9})[\s\-,]+(\d{4})$/.exec(s);
  if (named) {
    const month = MONTHS[named[2]!.slice(0, 3).toLowerCase()];
    if (month) return build(Number(named[3]), month, Number(named[1]), repairs);
  }
  const namedFirst = /^([A-Za-z]{3,9})\s+(\d{1,2}),?\s+(\d{4})$/.exec(s);
  if (namedFirst) {
    const month = MONTHS[namedFirst[1]!.slice(0, 3).toLowerCase()];
    if (month) return build(Number(namedFirst[3]), month, Number(namedFirst[2]), repairs);
  }

  if (/^\d{5}(\.0+)?$/.test(s)) {
    const serial = Number(s);
    if (serial >= 20000 && serial <= 80000) {
      repairs.push("Excel date number converted");
      return { ok: true, iso: excelSerialToIso(serial), repairs };
    }
  }

  return { ok: false, reason: "the date is not readable", impossible: false };
}

export interface DateOrderEvidence {
  /** Values that only make sense with the day first, such as 25/03/2026. */
  dayFirst: number;
  /** Values that only make sense with the month first, such as 03/25/2026. */
  monthFirst: number;
  /** Values that read either way, such as 03/04/2026. */
  either: number;
  /** ISO or named-month values, which carry their own order. */
  unambiguous: number;
}

export function dateOrderEvidence(values: readonly string[]): DateOrderEvidence {
  const evidence: DateOrderEvidence = { dayFirst: 0, monthFirst: 0, either: 0, unambiguous: 0 };
  for (const raw of values) {
    const s = toAsciiDigits(raw.trim()).replace(/[T ]00:00(:00(\.0+)?)?Z?$/, "");
    const parts = splitNumericDate(s);
    if (!parts || s.split(/[/\-.]/)[0]!.length === 4) {
      if (s !== "") evidence.unambiguous += 1;
      continue;
    }
    const [a, b] = parts;
    if (a > 12 && b <= 12) evidence.dayFirst += 1;
    else if (b > 12 && a <= 12) evidence.monthFirst += 1;
    else if (a <= 12 && b <= 12) evidence.either += 1;
  }
  return evidence;
}

/** The order the values themselves prove, or null if they do not settle it. */
export function provenDateOrder(evidence: DateOrderEvidence): DateOrder | null {
  if (evidence.dayFirst > 0 && evidence.monthFirst === 0) return "DMY";
  if (evidence.monthFirst > 0 && evidence.dayFirst === 0) return "MDY";
  if (evidence.dayFirst + evidence.monthFirst === 0) return null;
  // Mixed: go with the clear majority, leaving the minority to fail row checks.
  if (evidence.dayFirst >= evidence.monthFirst * 4) return "DMY";
  if (evidence.monthFirst >= evidence.dayFirst * 4) return "MDY";
  return null;
}
