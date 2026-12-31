import type { Field, MoneyField } from "../fields.ts";
import { MONEY_FIELDS } from "../fields.ts";
import { parseMoney } from "../values/money.ts";
import type { ColumnProfile } from "./profile.ts";

const PRODUCT_WORDS = /loan|card|auto|car|mortgage|bnpl|finance|personal|قرض|بطاقه|بطاقة|تمويل|سيارة|سياره/i;
const STATUS_WORDS = /current|overdue|written|settled|closed|active|legal|delinquent|default|bucket|npa|\d+\s*\+|dpd|منتظم|متاخر|متأخر|مشطوب|مغلق|نشط|قانوني|متعثر/i;

function categoryScore(p: ColumnProfile, words: RegExp): number {
  if (p.nonEmpty === 0 || p.distinctRatio > 0.2 || p.topValues.length === 0) return 0;
  const hits = p.topValues.filter((v) => words.test(v)).length / p.topValues.length;
  return hits >= 0.5 ? 0.6 + 0.35 * hits : 0.15;
}

/** How well the values of a column fit each field, 0 to 1, ignoring the header. */
export function valueScores(p: ColumnProfile): Map<Field, number> {
  const scores = new Map<Field, number>();
  if (p.nonEmpty === 0) return scores;
  const looksLikeOther = Math.max(p.phone, p.nationalId, p.date, p.personName);

  const refLike = p.code * (p.distinctRatio > 0.9 ? 1 : 0.5) * (p.shapeShare > 0.6 ? 1 : 0.8);
  scores.set("accountRef", Math.max(0, refLike - p.phone * 0.5 - p.nationalId * 0.5));
  scores.set("borrowerName", p.personName * (p.distinctRatio > 0.5 ? 1 : 0.4));
  scores.set("phone", p.phone);
  scores.set("nationalId", p.nationalId);
  scores.set("dueDate", p.date);
  scores.set("product", categoryScore(p, PRODUCT_WORDS));
  scores.set("status", categoryScore(p, STATUS_WORDS));

  const amountLike = p.numeric >= 0.9 && looksLikeOther < 0.3 ? 0.35 + 0.45 * p.money : 0;
  for (const f of MONEY_FIELDS) scores.set(f, amountLike);

  const dayLike =
    p.wholeNumber >= 0.95 && p.money < 0.1 && p.negative === 0 && (p.maxWhole ?? 0) <= 5000 && looksLikeOther < 0.3
      ? 0.8
      : 0;
  scores.set("daysPastDue", dayLike);
  return scores;
}

export interface MoneyRoles {
  roles: Map<number, MoneyField[]>;
  /** +1 when payments are written as positive amounts, -1 when written as negatives. */
  paymentSign: 1 | -1;
  share: number;
}

/**
 * Uses the rule opening + charges - payments = outstanding to work out which amount column is which.
 * The rule alone cannot tell payments from outstanding, so those two get both roles; headers decide.
 */
export function inferMoneyRoles(columns: ReadonlyMap<number, readonly string[]>, sampleRows = 400): MoneyRoles | null {
  const positions = [...columns.keys()].slice(0, 8);
  if (positions.length < 4) return null;
  const rowCount = Math.min(...positions.map((p) => columns.get(p)!.length));
  const step = Math.max(1, Math.floor(rowCount / sampleRows));
  const parsed = new Map<number, Array<number | null>>();
  for (const p of positions) {
    const values = columns.get(p)!;
    const out: Array<number | null> = [];
    for (let i = 0; i < rowCount; i += step) {
      const m = parseMoney(values[i] ?? "");
      out.push(m.ok ? m.fils : null);
    }
    parsed.set(p, out);
  }
  const n = parsed.get(positions[0]!)!.length;
  // Mean, not median: many accounts have paid nothing, which would put the payments median at zero.
  const meanSize = (p: number) => {
    const v = parsed.get(p)!.filter((x): x is number => x !== null).map(Math.abs);
    return v.length ? v.reduce((s, x) => s + x, 0) / v.length : 0;
  };

  let best: { cols: [number, number, number, number]; family: "pairs" | "sum"; share: number } | null = null;
  const consider = (cols: [number, number, number, number], family: "pairs" | "sum") => {
    const [a, b, c, d] = cols.map((p) => parsed.get(p)!);
    let hits = 0;
    let usable = 0;
    for (let i = 0; i < n; i++) {
      const va = a![i], vb = b![i], vc = c![i], vd = d![i];
      if (va == null || vb == null || vc == null || vd == null) continue;
      usable += 1;
      const ok = family === "pairs" ? va + vb === vc + vd : va + vb + vc === vd;
      if (ok) hits += 1;
    }
    const share = usable === 0 ? 0 : hits / usable;
    if (usable >= Math.min(20, n) && (!best || share > best.share)) best = { cols, family, share };
  };

  for (const a of positions)
    for (const b of positions)
      for (const c of positions)
        for (const d of positions) {
          if (new Set([a, b, c, d]).size < 4) continue;
          if (a < b && c < d && a < c) consider([a, b, c, d], "pairs");
          if (a < b && b < c) consider([a, b, c, d], "sum");
        }

  const found = best as { cols: [number, number, number, number]; family: "pairs" | "sum"; share: number } | null;
  if (!found || found.share < 0.6) return null;
  const roles = new Map<number, MoneyField[]>();
  const [a, b, c, d] = found.cols;
  if (found.family === "pairs") {
    // opening + charges = payments + outstanding. The pair holding the smallest amounts has the charges.
    const pairs: Array<[number, number]> = [[a, b], [c, d]];
    const smallest = [a, b, c, d].sort((x, y) => meanSize(x) - meanSize(y))[0]!;
    const plus = pairs.find((pair) => pair.includes(smallest))!;
    const minus = pairs.find((pair) => pair !== plus)!;
    const [big, small] = meanSize(plus[0]) >= meanSize(plus[1]) ? plus : [plus[1], plus[0]];
    roles.set(big, ["openingBalance"]);
    roles.set(small, ["chargesAdded"]);
    for (const p of minus) roles.set(p, ["paymentsReceived", "outstandingBalance"]);
    return { roles, paymentSign: 1, share: found.share };
  }
  // opening + charges + (negative payments) = outstanding.
  const addends = [a, b, c];
  const negativeShare = (p: number) => parsed.get(p)!.filter((x) => x !== null && x < 0).length / n;
  const payments = [...addends].sort((x, y) => negativeShare(y) - negativeShare(x))[0]!;
  if (negativeShare(payments) < 0.3) return null;
  const rest = addends.filter((p) => p !== payments);
  const [big, small] = meanSize(rest[0]!) >= meanSize(rest[1]!) ? [rest[0]!, rest[1]!] : [rest[1]!, rest[0]!];
  roles.set(d, ["outstandingBalance"]);
  roles.set(payments, ["paymentsReceived"]);
  roles.set(big, ["openingBalance"]);
  roles.set(small, ["chargesAdded"]);
  return { roles, paymentSign: -1, share: found.share };
}

/** A compact record of what a column looked like, kept with each accepted format version. */
export interface ColumnSignature {
  shape: string | null;
  shapeShare: number;
  medianFils: number | null;
  kinds: [number, number, number, number, number, number];
  distinctRatio: number;
}

export function signatureOf(p: ColumnProfile): ColumnSignature {
  return {
    shape: p.shape,
    shapeShare: p.shapeShare,
    medianFils: p.medianFils,
    kinds: [p.phone, p.nationalId, p.date, p.numeric, p.personName, p.code],
    distinctRatio: p.distinctRatio,
  };
}

/** 0 to 1: how much a column's values look like a column from the previous accepted file. */
export function signatureSimilarity(a: ColumnSignature, b: ColumnSignature): number {
  const kindDistance = a.kinds.reduce((sum, k, i) => sum + Math.abs(k - b.kinds[i]!), 0) / 2;
  let score = Math.max(0, 1 - kindDistance) * 0.45;
  const distinctCloseness = Math.max(0, 1 - Math.abs(a.distinctRatio - b.distinctRatio) * 3);
  const textual = a.kinds[4]! > 0.5 || b.kinds[4]! > 0.5;
  const fixedShape = a.shapeShare > 0.5 && b.shapeShare > 0.5 && !textual;
  // Shape only says something for codes, phones and IDs written one way. For free text and plain numbers
  // the spread of distinct values stands in for it.
  if (fixedShape) score += a.shape === b.shape ? 0.3 : 0;
  else score += 0.3 * distinctCloseness;
  if (a.medianFils !== null && b.medianFils !== null && a.kinds[3]! > 0.9 && b.kinds[3]! > 0.9) {
    const ra = Math.max(Math.abs(a.medianFils), 1);
    const rb = Math.max(Math.abs(b.medianFils), 1);
    const logRatio = Math.abs(Math.log(ra / rb));
    score += 0.25 * Math.max(0, 1 - logRatio / Math.log(1.6));
  } else {
    score += 0.25 * distinctCloseness;
  }
  return Math.min(1, score);
}
