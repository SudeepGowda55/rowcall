import { FIELDS, FIELD_LABELS, REQUIRED_FIELDS, isMoneyField, type Field } from "../fields.ts";
import { maskSample } from "../mask.ts";
import { headerScores, normalizeHeader } from "./headers.ts";
import { profileColumn, type ColumnProfile } from "./profile.ts";
import {
  inferMoneyRoles,
  signatureOf,
  signatureSimilarity,
  valueScores,
  type ColumnSignature,
  type MoneyRoles,
} from "./values.ts";

/** A column as it was in the lender's last accepted format version. */
export interface KnownColumn {
  position: number;
  header: string;
  field: Field | null;
  signature: ColumnSignature | null;
}

export interface Candidate {
  field: Field;
  score: number;
}

/** auto: matched by the engine. person: waiting for a person. confirmed: settled by a person. extra: kept aside. */
export type MatchDecision = "auto" | "person" | "confirmed" | "extra";

export interface ColumnMatch {
  position: number;
  header: string;
  field: Field | null;
  decision: MatchDecision;
  score: number;
  because: string;
  candidates: Candidate[];
  /** Three masked example cells, for a person deciding. */
  samples: string[];
  signature: ColumnSignature;
}

export interface MatchResult {
  columns: ColumnMatch[];
  moneyRoles: MoneyRoles | null;
  missingRequired: Field[];
}

export const AUTO_SCORE = 0.72;
export const AUTO_MARGIN = 0.1;
export const PERSON_SCORE = 0.4;

/** Fields whose values are distinctive enough to stand on their own when the header says nothing. */
const DISTINCT_VALUES: ReadonlySet<Field> = new Set(["phone", "nationalId", "borrowerName", "dueDate", "accountRef"]);

interface Scored {
  score: number;
  because: string;
}

function scoreColumn(
  header: string,
  profile: ColumnProfile,
  values: Map<Field, number>,
  learned: KnownColumn | undefined,
  previousByField: Map<Field, KnownColumn>,
  signature: ColumnSignature,
): Map<Field, Scored> {
  const headerFit = headerScores(header);
  const out = new Map<Field, Scored>();
  for (const field of FIELDS) {
    const h = headerFit.get(field) ?? 0;
    const v = values.get(field) ?? 0;
    let best: Scored = { score: 0, because: "" };
    const offer = (score: number, because: string) => {
      if (score > best.score) best = { score, because };
    };

    if (learned && learned.field === field) {
      offer(v < 0.15 && profile.nonEmpty > 0 ? 0.5 : 0.85 + 0.15 * v, "same header as the last accepted file");
    }
    if (h >= 0.99) offer(0.75 + 0.25 * v, `"${header}" is a known name for ${FIELD_LABELS[field].toLowerCase()}`);
    else if (h > 0) offer(0.55 * h + 0.45 * v, `"${header}" partly matches ${FIELD_LABELS[field].toLowerCase()}`);
    offer(0.45 * v, "the values fit");
    if (DISTINCT_VALUES.has(field) && v >= 0.85) offer(0.45 + 0.35 * v, "the values clearly look like this field");

    const previous = previousByField.get(field);
    if (previous?.signature && v >= 0.3) {
      const s = signatureSimilarity(signature, previous.signature);
      if (s >= 0.8) offer(0.55 + 0.4 * s, `the values match last time's "${previous.header}" column`);
    }

    // Values that contradict the header drag the score down.
    if (best.score > 0 && v < 0.15 && profile.nonEmpty > 0 && !(learned && learned.field === field)) {
      best = { score: best.score * 0.55, because: `${best.because}, but the values do not fit` };
    }
    out.set(field, best);
  }
  return out;
}

/**
 * Matches each incoming column to a canonical field. Clear winners are matched automatically;
 * unclear ones wait for a person with their top candidates and masked samples.
 */
export function matchColumns(
  headers: readonly string[],
  columnValues: readonly (readonly string[])[],
  previous: readonly KnownColumn[] | null,
): MatchResult {
  const profiles = columnValues.map((values) => profileColumn(values));
  const signatures = profiles.map(signatureOf);
  const learnedByHeader = new Map<string, KnownColumn>();
  const previousByField = new Map<Field, KnownColumn>();
  for (const col of previous ?? []) {
    learnedByHeader.set(normalizeHeader(col.header), col);
    if (col.field) previousByField.set(col.field, col);
  }

  const values = profiles.map(valueScores);
  const moneyCandidates = new Map<number, readonly string[]>();
  profiles.forEach((p, i) => {
    if ((values[i]!.get("openingBalance") ?? 0) > 0) moneyCandidates.set(i, columnValues[i]!);
  });
  const moneyRoles = inferMoneyRoles(moneyCandidates);
  if (moneyRoles) {
    for (const [position, roles] of moneyRoles.roles) {
      const v = values[position]!;
      const base = v.get("openingBalance") ?? 0;
      for (const f of ["openingBalance", "chargesAdded", "paymentsReceived", "outstandingBalance"] as const) {
        v.set(f, roles.includes(f) ? Math.min(1, base + (roles.length === 1 ? 0.35 : 0.15)) : base * 0.6);
      }
    }
  }

  const scores = headers.map((header, i) =>
    scoreColumn(header, profiles[i]!, values[i]!, learnedByHeader.get(normalizeHeader(header)), previousByField, signatures[i]!),
  );

  // Greedy one-to-one assignment, best pairs first.
  const pairs: Array<{ col: number; field: Field; score: number }> = [];
  scores.forEach((m, col) => m.forEach((s, field) => s.score > 0 && pairs.push({ col, field, score: s.score })));
  pairs.sort((a, b) => b.score - a.score || a.col - b.col);
  const fieldOf = new Map<number, Field>();
  const colOf = new Map<Field, number>();
  for (const p of pairs) {
    if (fieldOf.has(p.col) || colOf.has(p.field) || p.score < 0.2) continue;
    fieldOf.set(p.col, p.field);
    colOf.set(p.field, p.col);
  }

  const columns: ColumnMatch[] = headers.map((header, col) => {
    const m = scores[col]!;
    const candidates = [...m.entries()]
      .filter(([, s]) => s.score > 0.15)
      .sort((a, b) => b[1].score - a[1].score)
      .slice(0, 3)
      .map(([field, s]) => ({ field, score: round(s.score) }));
    const samples = pickSamples(columnValues[col]!).map((v) => maskSample(v, fieldOf.get(col) ?? candidates[0]?.field));
    const base = { position: col, header, candidates, samples, signature: signatures[col]! };
    const learned = learnedByHeader.get(normalizeHeader(header));
    const field = fieldOf.get(col);

    if (profiles[col]!.nonEmpty === 0) {
      return { ...base, field: null, decision: "extra" as const, score: 0, because: "the column is empty" };
    }
    if (!field) {
      if (learned && learned.field === null) {
        return { ...base, field: null, decision: "extra" as const, score: 1, because: "left out last time too" };
      }
      return { ...base, field: null, decision: "extra" as const, score: 0, because: "no field fits, so it is kept aside" };
    }
    const chosen = m.get(field)!;
    const otherFields = Math.max(0, ...[...m.entries()].filter(([f]) => f !== field).map(([, s]) => s.score));
    const otherColumns = Math.max(0, ...scores.filter((_, c) => c !== col).map((s) => s.get(field)?.score ?? 0));
    const clear =
      chosen.score >= AUTO_SCORE && chosen.score - otherFields >= AUTO_MARGIN && chosen.score - otherColumns >= AUTO_MARGIN;
    if (clear) return { ...base, field, decision: "auto" as const, score: round(chosen.score), because: chosen.because };
    // Ask rather than drop when the field matters, or when last time's file had it and this column is the best fit.
    if (chosen.score >= PERSON_SCORE || REQUIRED_FIELDS.includes(field) || isMoneyField(field) || previousByField.has(field)) {
      return { ...base, field, decision: "person" as const, score: round(chosen.score), because: unclearReason(chosen, otherFields, otherColumns) };
    }
    return { ...base, field: null, decision: "extra" as const, score: round(chosen.score), because: "no field fits well, so it is kept aside" };
  });

  // A required field with no column: offer the best column that was set aside, rather than give up.
  for (const field of REQUIRED_FIELDS) {
    if (columns.some((c) => c.field === field)) continue;
    let best: { col: number; score: number } | null = null;
    columns.forEach((c, col) => {
      if (c.decision !== "extra" || profiles[col]!.nonEmpty === 0) return;
      const score = scores[col]!.get(field)?.score ?? 0;
      if (score >= 0.15 && (!best || score > best.score)) best = { col, score };
    });
    const found = best as { col: number; score: number } | null;
    if (found) {
      const c = columns[found.col]!;
      const candidates = [{ field, score: round(found.score) }, ...c.candidates.filter((x) => x.field !== field)].slice(0, 3);
      columns[found.col] = { ...c, field, decision: "person", score: round(found.score), candidates, because: `nothing else fits ${FIELD_LABELS[field].toLowerCase()}, which is required` };
    }
  }

  const matched = new Set(columns.filter((c) => c.field).map((c) => c.field!));
  const missingRequired = REQUIRED_FIELDS.filter((f) => !matched.has(f));
  return { columns, moneyRoles, missingRequired };
}

function unclearReason(chosen: Scored, otherFields: number, otherColumns: number): string {
  if (chosen.score < AUTO_SCORE) return `best guess, but not sure (${chosen.because})`;
  if (chosen.score - otherFields < AUTO_MARGIN) return "two fields fit about equally well";
  if (chosen.score - otherColumns < AUTO_MARGIN) return "another column fits this field about as well";
  return chosen.because;
}

function pickSamples(values: readonly string[]): string[] {
  const nonEmpty = values.filter((v) => v.trim() !== "");
  if (nonEmpty.length <= 3) return nonEmpty.slice();
  const mid = Math.floor(nonEmpty.length / 2);
  return [nonEmpty[0]!, nonEmpty[mid]!, nonEmpty[nonEmpty.length - 1]!];
}

function round(n: number): number {
  return Math.round(n * 100) / 100;
}
