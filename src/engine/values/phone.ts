import { hasArabicIndicDigits, toAsciiDigits } from "./text.ts";

export type PhoneResult =
  | { ok: true; value: string | null; repairs: string[] }
  | { ok: false; reason: string };

const SCIENTIFIC = /^(\d)(?:\.(\d+))?e\+?(\d+)$/i;

/** True when Excel has turned a phone into a number like 9.71501E+11. */
export function looksLikeExcelNumber(value: string): boolean {
  return SCIENTIFIC.test(value.trim());
}

/**
 * Normalises a UAE mobile number to +9715XXXXXXXX.
 * A number Excel shortened to scientific notation has lost digits for good and is refused.
 */
export function parsePhone(raw: string): PhoneResult {
  const repairs: string[] = [];
  let s = raw.trim();
  if (s === "") return { ok: true, value: null, repairs };
  if (s !== raw) repairs.push("extra spaces removed");
  if (hasArabicIndicDigits(s)) repairs.push("Arabic-Indic digits converted");
  s = toAsciiDigits(s);

  const sci = SCIENTIFIC.exec(s);
  if (sci) {
    const mantissa = (sci[1] ?? "") + (sci[2] ?? "");
    const exponent = Number(sci[3]);
    if (mantissa.length < exponent + 1) {
      return {
        ok: false,
        // The value itself is not repeated here: reasons are shown to people, and phones are masked.
        reason: "Excel turned this phone into a rounded number and the last digits are gone, so it cannot be repaired",
      };
    }
    s = mantissa.padEnd(exponent + 1, "0");
    repairs.push("expanded from Excel number format");
  }

  const plus = s.startsWith("+");
  const digits = s.replace(/[\s\-().]/g, "").replace(/^\+/, "");
  if (!/^\d+$/.test(digits)) return { ok: false, reason: "the phone number has letters or symbols in it" };

  let local: string | null = null;
  if (digits.startsWith("00971")) local = digits.slice(5);
  else if (digits.startsWith("971")) local = digits.slice(3);
  else if (!plus && digits.startsWith("0")) local = digits.slice(1);
  else if (!plus && digits.length === 9 && digits.startsWith("5")) {
    local = digits;
    repairs.push("leading zero restored");
  }

  if (local === null) return { ok: false, reason: "the phone number is not a UAE number" };
  if (local.startsWith("0")) local = local.slice(1);
  if (local.length !== 9) {
    return { ok: false, reason: `the phone number has ${local.length < 9 ? "too few" : "too many"} digits` };
  }
  return { ok: true, value: `+971${local}`, repairs };
}
