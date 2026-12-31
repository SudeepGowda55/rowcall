const ARABIC_INDIC_DIGITS = /[\u0660-\u0669\u06F0-\u06F9]/g;

export function hasArabicIndicDigits(value: string): boolean {
  return /[\u0660-\u0669\u06F0-\u06F9]/.test(value);
}

/** Converts Arabic-Indic and Persian digits, and the Arabic decimal and thousands marks, to ASCII. */
export function toAsciiDigits(value: string): string {
  return value
    .replace(ARABIC_INDIC_DIGITS, (ch) => String(ch.charCodeAt(0) & 0xf))
    .replace(/\u066B/g, ".")
    .replace(/\u066C/g, ",");
}

/** Trims and collapses runs of whitespace (including non-breaking spaces). */
export function tidySpaces(value: string): string {
  return value.replace(/[\s\u00A0\u200F\u200E]+/g, " ").trim();
}

export interface TextResult {
  value: string | null;
  repairs: string[];
}

export function cleanText(raw: string): TextResult {
  const value = tidySpaces(raw);
  if (value === "") return { value: null, repairs: [] };
  return { value, repairs: value !== raw ? ["extra spaces removed"] : [] };
}
