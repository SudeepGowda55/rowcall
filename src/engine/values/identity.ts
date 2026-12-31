import { hasArabicIndicDigits, toAsciiDigits } from "./text.ts";

export type IdResult =
  | { ok: true; value: string | null; repairs: string[] }
  | { ok: false; reason: string };

/** Normalises a 15-digit national ID to 000-0000-0000000-0, restoring leading zeros a spreadsheet dropped. */
export function parseNationalId(raw: string): IdResult {
  const repairs: string[] = [];
  let s = raw.trim();
  if (s === "") return { ok: true, value: null, repairs };
  if (s !== raw) repairs.push("extra spaces removed");
  if (hasArabicIndicDigits(s)) repairs.push("Arabic-Indic digits converted");
  s = toAsciiDigits(s);
  if (/e\+?\d+$/i.test(s)) {
    return { ok: false, reason: "Excel turned this ID into a rounded number, so it cannot be repaired" };
  }
  let digits = s.replace(/[\s\-]/g, "");
  if (!/^\d+$/.test(digits)) return { ok: false, reason: "the ID has letters or symbols in it" };
  if (digits.length > 15) return { ok: false, reason: "the ID has too many digits" };
  if (digits.length < 15) {
    if (digits.length < 10) return { ok: false, reason: "the ID has too few digits" };
    digits = digits.padStart(15, "0");
    repairs.push("leading zeros restored");
  }
  const value = `${digits.slice(0, 3)}-${digits.slice(3, 7)}-${digits.slice(7, 14)}-${digits.slice(14)}`;
  return { ok: true, value, repairs };
}

export type IntResult =
  | { ok: true; value: number | null; repairs: string[] }
  | { ok: false; reason: string };

/** Reads a whole number of days. */
export function parseDays(raw: string): IntResult {
  const repairs: string[] = [];
  let s = raw.trim();
  if (s === "") return { ok: true, value: null, repairs };
  if (s !== raw) repairs.push("extra spaces removed");
  if (hasArabicIndicDigits(s)) repairs.push("Arabic-Indic digits converted");
  s = toAsciiDigits(s).replace(/,/g, "");
  const m = /^(\d+)(?:\.0+)?$/.exec(s);
  if (!m) return { ok: false, reason: "days past due is not a whole number" };
  const value = Number(m[1]);
  if (value > 36_500) return { ok: false, reason: "days past due is more than a hundred years" };
  return { ok: true, value, repairs };
}
