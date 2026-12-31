import { parseMoney } from "../values/money.ts";
import { parsePhone, looksLikeExcelNumber } from "../values/phone.ts";
import { parseDate, dateOrderEvidence, type DateOrderEvidence } from "../values/dates.ts";
import { parseNationalId } from "../values/identity.ts";
import { toAsciiDigits } from "../values/text.ts";

/** What the values of one column look like. Fractions are of non-empty cells. */
export interface ColumnProfile {
  nonEmpty: number;
  phone: number;
  nationalId: number;
  date: number;
  /** Parses as an amount and is written like one (decimals, separators or a currency label). */
  money: number;
  /** Parses as an amount at all, including plain whole numbers. */
  numeric: number;
  wholeNumber: number;
  personName: number;
  code: number;
  negative: number;
  distinctRatio: number;
  /** Most common letter/digit shape, e.g. "AAA-999999". */
  shape: string | null;
  shapeShare: number;
  /** Median as fils when the column is numeric. */
  medianFils: number | null;
  maxWhole: number | null;
  dateEvidence: DateOrderEvidence;
  topValues: string[];
}

const SAMPLE_LIMIT = 600;

export function shapeOf(value: string): string {
  return toAsciiDigits(value.trim())
    .replace(/[A-Za-z]/g, "A")
    .replace(/\d/g, "9")
    .replace(/\p{L}/gu, "L");
}

const NAME = /^[\p{L}'.\-]{2,}(\s+[\p{L}'.\-]{1,}){1,4}$/u;
const CODE = /^(?=.*\d)[A-Za-z0-9][A-Za-z0-9\-/_.]{3,24}$/;
const CATEGORY = /\b(loan|card|credit|auto|mortgage|personal|bnpl|current|overdue|written|settled|closed|active|legal|default|delinquent|bucket)\b/i;

export function profileColumn(values: readonly string[]): ColumnProfile {
  const cells = values.map((v) => v.trim()).filter((v) => v !== "");
  const sample = cells.length > SAMPLE_LIMIT ? spread(cells, SAMPLE_LIMIT) : cells;
  const n = sample.length;
  const share = (count: number) => (n === 0 ? 0 : count / n);

  let phone = 0, nationalId = 0, date = 0, money = 0, numeric = 0, whole = 0, name = 0, code = 0, negative = 0;
  const amounts: number[] = [];
  const shapes = new Map<string, number>();
  const counts = new Map<string, number>();
  let maxWhole: number | null = null;

  for (const v of sample) {
    const ascii = toAsciiDigits(v);
    const digits = ascii.replace(/\D/g, "");
    const phoneResult = parsePhone(v);
    if ((phoneResult.ok && phoneResult.value) || (looksLikeExcelNumber(v) && /^9\.7/.test(ascii))) phone += 1;
    if (digits.length >= 12 && digits.length <= 15 && !/[.,]/.test(ascii) && parseNationalId(v).ok && !phoneResult.ok) {
      nationalId += 1;
    }
    if (/[/\-.]/.test(ascii) || /[A-Za-z]{3}/.test(ascii)) {
      if (parseDate(v).ok || parseDate(v, "MDY").ok) date += 1;
    }
    const m = parseMoney(v);
    if (m.ok) {
      numeric += 1;
      amounts.push(m.fils);
      if (m.fils < 0) negative += 1;
      if (/\.\d{2}$|,\d{3}|aed|د\.?إ|^\(.*\)$/i.test(ascii)) money += 1;
      if (/^-?\d+$/.test(ascii)) {
        whole += 1;
        const w = Number(ascii);
        if (maxWhole === null || w > maxWhole) maxWhole = w;
      }
    }
    if (NAME.test(v) && !/\d/.test(v) && !CATEGORY.test(v)) name += 1;
    if (CODE.test(ascii) && /[A-Za-z\-/]/.test(ascii) && !(m.ok && /^-?[\d,.]+$/.test(ascii))) code += 1;
    else if (/^\d{5,12}$/.test(ascii) && !phoneResult.ok) code += 0.5;
    const sh = shapeOf(v);
    shapes.set(sh, (shapes.get(sh) ?? 0) + 1);
    counts.set(v, (counts.get(v) ?? 0) + 1);
  }

  let shape: string | null = null;
  let shapeCount = 0;
  for (const [s, c] of shapes) if (c > shapeCount) [shape, shapeCount] = [s, c];

  amounts.sort((a, b) => a - b);
  const topValues = [...counts.entries()].sort((a, b) => b[1] - a[1]).slice(0, 8).map(([v]) => v);

  return {
    nonEmpty: cells.length,
    phone: share(phone),
    nationalId: share(nationalId),
    date: share(date),
    money: share(money),
    numeric: share(numeric),
    wholeNumber: share(whole),
    personName: share(name),
    code: share(code),
    negative: share(negative),
    distinctRatio: n === 0 ? 0 : counts.size / n,
    shape,
    shapeShare: share(shapeCount),
    medianFils: amounts.length > 0 ? amounts[Math.floor(amounts.length / 2)]! : null,
    maxWhole,
    dateEvidence: dateOrderEvidence(sample),
    // Only category-like columns keep example values, so names and phones never land in a profile.
    topValues: n > 0 && counts.size / n < 0.2 ? topValues : [],
  };
}

/** Picks `limit` values spread evenly through the list, so the end of the file counts too. */
function spread<T>(items: readonly T[], limit: number): T[] {
  const out: T[] = [];
  const step = items.length / limit;
  for (let i = 0; i < limit; i++) out.push(items[Math.floor(i * step)]!);
  return out;
}
