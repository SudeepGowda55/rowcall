import { hasArabicIndicDigits, toAsciiDigits } from "./text.ts";

/** How the file writes amounts: in dirhams with decimals, or as whole fils. */
export type AmountUnit = "aed" | "fils";

export type MoneyResult =
  | { ok: true; fils: number; repairs: string[] }
  | { ok: false; reason: string };

/** One billion dirhams. Larger values are treated as unreadable, which also keeps sums exact. */
const MAX_FILS = 100_000_000_000;

const CURRENCY = /^(?:aed|dhs?\.?|د\.?\s?إ\.?|درهم)\s*|\s*(?:aed|dhs?\.?|د\.?\s?إ\.?|درهم)$/i;

/**
 * Reads an amount written by a person or a spreadsheet and returns integer fils.
 * Never uses floating point: the digits are split on the decimal point and joined as integers.
 */
export function parseMoney(raw: string, unit: AmountUnit = "aed"): MoneyResult {
  const repairs: string[] = [];
  let s = raw;

  if (hasArabicIndicDigits(s)) {
    s = toAsciiDigits(s);
    repairs.push("Arabic-Indic digits converted");
  } else {
    s = toAsciiDigits(s);
  }

  const trimmed = s.replace(/[\u00A0]/g, " ").trim();
  if (trimmed === "") return { ok: false, reason: "the amount is empty" };
  if (trimmed !== s) repairs.push("extra spaces removed");
  s = trimmed;

  let negative = false;
  // A sign written before the currency label: "-AED 1,250.00".
  s = s.replace(/^\u2212/, "-");
  if (/^-\s*\D/.test(s) && CURRENCY.test(s.slice(1).trim())) {
    negative = true;
    s = s.slice(1).trim();
  }

  if (CURRENCY.test(s)) {
    s = s.replace(CURRENCY, "").trim();
    repairs.push("currency label removed");
  }

  const bracketed = /^\((.*)\)$/.exec(s);
  if (bracketed) {
    if (negative) return { ok: false, reason: "the amount has two minus signs" };
    negative = true;
    s = (bracketed[1] ?? "").trim();
    repairs.push("brackets read as a negative amount");
    if (CURRENCY.test(s)) s = s.replace(CURRENCY, "").trim();
  }
  s = s.replace(/^\u2212/, "-");
  if (s.startsWith("-")) {
    if (negative) return { ok: false, reason: "the amount has two minus signs" };
    negative = true;
    s = s.slice(1).trim();
  } else if (s.startsWith("+")) {
    s = s.slice(1).trim();
  }

  if (/^\d{1,3}([, ]\d{3})+(\.\d+)?$/.test(s)) {
    s = s.replace(/[, ]/g, "");
    repairs.push("thousands separators removed");
  }

  if (unit === "fils") {
    const m = /^(\d+)(?:\.0+)?$/.exec(s);
    if (!m) return { ok: false, reason: "the amount is not a whole number of fils" };
    return finish(Number(m[1]), negative, repairs);
  }

  const m = /^(\d+)(?:\.(\d{1,2}))?$/.exec(s) ?? /^()\.(\d{1,2})$/.exec(s);
  if (!m) {
    if (/^\d+\.\d{3,}$/.test(s)) return { ok: false, reason: "the amount has more than two decimal places" };
    return { ok: false, reason: "the amount is not a number" };
  }
  const whole = m[1] === "" ? 0 : Number(m[1]);
  const fraction = Number((m[2] ?? "").padEnd(2, "0"));
  if (!Number.isSafeInteger(whole) || whole > MAX_FILS / 100) {
    return { ok: false, reason: "the amount is too large to be real" };
  }
  return finish(whole * 100 + fraction, negative, repairs);
}

function finish(fils: number, negative: boolean, repairs: string[]): MoneyResult {
  if (!Number.isSafeInteger(fils) || fils > MAX_FILS) {
    return { ok: false, reason: "the amount is too large to be real" };
  }
  return { ok: true, fils: negative && fils !== 0 ? -fils : fils, repairs };
}

/** Formats fils as "12,345.67" for messages. */
export function formatFils(fils: number): string {
  const sign = fils < 0 ? "-" : "";
  const abs = Math.abs(fils);
  const whole = Math.trunc(abs / 100).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  const fraction = (abs % 100).toString().padStart(2, "0");
  return `${sign}${whole}.${fraction}`;
}
