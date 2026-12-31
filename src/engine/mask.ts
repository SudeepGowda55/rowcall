import type { Field } from "./fields.ts";

/** "Omar Haddad" -> "O*** H*****" */
export function maskName(value: string): string {
  return value
    .split(/\s+/)
    .filter(Boolean)
    .map((word) => {
      const chars = Array.from(word);
      return chars[0] + "*".repeat(Math.max(chars.length - 1, 1));
    })
    .join(" ");
}

/** Keeps the first three and last two digits: "+971500001234" -> "+971 ** *** **34". */
export function maskPhone(value: string): string {
  const digits = value.replace(/\D/g, "");
  if (digits.length < 6) return "*".repeat(Math.max(digits.length, 3));
  const head = value.trim().startsWith("+") ? `+${digits.slice(0, 3)}` : digits.slice(0, 3);
  return `${head} ** *** **${digits.slice(-2)}`;
}

/** Keeps the first three digits and the check digit: "000-1985-1234567-1" -> "000-****-*******-1". */
export function maskId(value: string): string {
  const digits = value.replace(/\D/g, "");
  if (digits.length < 6) return "*".repeat(Math.max(digits.length, 3));
  return `${digits.slice(0, 3)}-****-*******-${digits.slice(-1)}`;
}

/** Masks anything else: keeps the first and last character. Used for cells we cannot classify. */
export function maskGeneric(value: string): string {
  const chars = Array.from(value.trim());
  if (chars.length <= 2) return "*".repeat(chars.length);
  return chars[0] + "*".repeat(chars.length - 2) + chars[chars.length - 1];
}

export function maskField(field: Field, value: string | null): string | null {
  if (value === null || value === "") return value;
  switch (field) {
    case "borrowerName":
      return maskName(value);
    case "phone":
      return maskPhone(value);
    case "nationalId":
      return maskId(value);
    default:
      return value;
  }
}

/** Category words that are safe to show even though they look like a two-word name. */
const CATEGORY_WORDS = /\b(loan|card|credit|auto|car|mortgage|personal|bnpl|current|overdue|written|off|settled|closed|active|legal|default|delinquent|bucket|paid|open|restructured|business|home)\b/i;

/**
 * Masks a sample cell from a column we have not matched yet. Amounts, dates and codes stay readable
 * so a person can recognise the column; anything that could be a phone, ID or name is masked.
 */
export function maskSample(value: string, field?: Field | null): string {
  const v = value.trim();
  if (field) {
    const masked = maskField(field, v);
    if (masked !== v) return masked ?? "";
  }
  const digits = v.replace(/\D/g, "");
  if (/^\d(\.\d+)?e\+?\d+$/i.test(v)) return maskPhone(v);
  if (/^[+\d\s\-()]+$/.test(v) && digits.length >= 14) return maskId(v);
  if (/^[+\d\s\-()]+$/.test(v) && digits.length >= 9) return maskPhone(v);
  if (/^[\p{L}'.\-]+(\s+[\p{L}'.\-]+){1,4}$/u.test(v) && !CATEGORY_WORDS.test(v)) return maskName(v);
  return v;
}

/** Masks a raw cell from a personal column but keeps its shape, so "9.71501E+11" still reads as an Excel number. */
export function maskRawCell(field: Field, raw: string): string {
  const v = raw.trim();
  if (v === "") return raw;
  const sci = /^(\d)\.(\d+)(e\+?\d+)$/i.exec(v);
  if (sci) return `${sci[1]}.${sci[2]!.slice(0, 2)}${"*".repeat(Math.max(sci[2]!.length - 2, 1))}${sci[3]}`;
  if (field === "borrowerName") return maskName(v);
  if (/\d/.test(v) && v.replace(/\D/g, "").length >= 6) return field === "nationalId" ? maskId(v) : maskPhone(v);
  return maskGeneric(v);
}
