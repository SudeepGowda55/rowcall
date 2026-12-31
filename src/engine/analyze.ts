import { FIELD_LABELS, REQUIRED_FIELDS, type Field } from "./fields.ts";
import { compareWithPrevious, type AcceptedFormat, type Change, type FileProfile } from "./drift.ts";
import { matchColumns, type ColumnMatch } from "./match/match.ts";
import type { ReadResult } from "./read/types.ts";
import { DEFAULT_OPTIONS, type FormatOptions, type Mapping } from "./rows.ts";
import { dateOrderEvidence, provenDateOrder } from "./values/dates.ts";
import { parseMoney } from "./values/money.ts";

export type AnalysisStatus = "ready" | "waiting_for_person" | "stopped";

export interface Analysis {
  status: AnalysisStatus;
  columns: ColumnMatch[];
  mapping: Mapping;
  options: FormatOptions;
  profile: FileProfile;
  changes: Change[];
  missingRequired: Field[];
}

/** A person's answer for each unclear column: the field it holds, or null to keep it aside. */
export type SettledColumns = Record<number, Field | null>;

/**
 * Works out what a file is: which column is which, how to read its values, and how it differs from the
 * lender's last accepted format. Nothing is loaded here.
 */
export function analyze(read: ReadResult, previous: AcceptedFormat | null, settled: SettledColumns | null = null): Analysis {
  const columnValues = read.headers.map((_, i) => read.rows.map((r) => r.cells[i] ?? ""));
  const match = matchColumns(read.headers, columnValues, previous?.columns ?? null);
  let columns = match.columns;

  if (settled) {
    const taken = new Set(Object.values(settled).filter((f): f is Field => f !== null));
    columns = columns.map((c) => {
      if (c.position in settled) {
        const field = settled[c.position] ?? null;
        return { ...c, field, decision: field ? "confirmed" : "extra", because: "settled by a person", score: 1 };
      }
      // A field a person gave to another column is taken from any automatic guess.
      if (c.field && taken.has(c.field)) return { ...c, field: null, decision: "extra", because: "a person chose another column for this field" };
      return c;
    });
  }

  const mapping: Mapping = {};
  for (const c of columns) if (c.field) mapping[c.field] = c.position;

  const dueValues = mapping.dueDate === undefined ? [] : columnValues[mapping.dueDate]!;
  const evidence = mapping.dueDate === undefined ? null : dateOrderEvidence(dueValues.filter((v) => v.trim() !== ""));
  const observedOrder = evidence ? provenDateOrder(evidence) : null;
  const paymentValues = mapping.paymentsReceived === undefined ? [] : columnValues[mapping.paymentsReceived]!;
  const negativeShare = shareNegative(paymentValues);
  const observedSign: 1 | -1 | null =
    negativeShare === null ? (match.moneyRoles?.paymentSign ?? null) : negativeShare > 0.5 ? -1 : 1;

  const options: FormatOptions = previous
    ? { ...previous.options }
    : { ...DEFAULT_OPTIONS, dateOrder: observedOrder ?? DEFAULT_OPTIONS.dateOrder, paymentSign: observedSign ?? 1 };

  const profile = profileFile(read, mapping, columnValues, options);
  const changes = compareWithPrevious(previous, {
    columns,
    profile,
    observed: { dateOrder: observedOrder, paymentSign: observedSign },
  });

  const missingRequired = REQUIRED_FIELDS.filter((f) => mapping[f] === undefined);
  if (!previous && missingRequired.length > 0) {
    changes.push({
      kind: "required_missing",
      risky: true,
      sentence: `No column could be found for ${missingRequired.map((f) => FIELD_LABELS[f].toLowerCase()).join(", ")}, so no row can load.`,
      examples: [],
      actions: ["reject"],
    });
  }

  const needsPerson = columns.some((c) => c.decision === "person");
  const stopped = changes.some((c) => c.risky);
  const status: AnalysisStatus = needsPerson ? "waiting_for_person" : stopped ? "stopped" : "ready";
  return { status, columns, mapping, options, profile, changes, missingRequired };
}

function shareNegative(values: readonly string[]): number | null {
  let nonZero = 0;
  let negative = 0;
  for (const v of values) {
    const m = parseMoney(v);
    if (!m.ok || m.fils === 0) continue;
    nonZero += 1;
    if (m.fils < 0) negative += 1;
  }
  return nonZero === 0 ? null : negative / nonZero;
}

/** The file profile as read with the given options. Stored with a run once its reading is decided. */
export function profileFor(read: ReadResult, mapping: Mapping, options: FormatOptions): FileProfile {
  const columnValues = read.headers.map((_, i) => read.rows.map((r) => r.cells[i] ?? ""));
  return profileFile(read, mapping, columnValues, options);
}

function profileFile(
  read: ReadResult,
  mapping: Mapping,
  columnValues: readonly (readonly string[])[],
  options: FormatOptions,
): FileProfile {
  const paymentNegativeShare =
    mapping.paymentsReceived === undefined ? null : shareNegative(columnValues[mapping.paymentsReceived]!);
  const dateEvidence =
    mapping.dueDate === undefined ? null : dateOrderEvidence(columnValues[mapping.dueDate]!.filter((v) => v.trim() !== ""));
  // Amounts are read leniently as dirhams, then scaled by the expected unit, so a file sent in the
  // other unit shows up as a hundredfold jump against last time.
  const scale = options.amountUnit === "fils" ? 100 : 1;
  const sizes: number[] = [];
  for (const f of ["openingBalance", "outstandingBalance"] as const) {
    const p = mapping[f];
    if (p === undefined) continue;
    for (const v of columnValues[p]!) {
      const m = parseMoney(v);
      if (m.ok && m.fils > 0) sizes.push(m.fils);
    }
  }
  sizes.sort((a, b) => a - b);

  let totals: FileProfile["totals"] = null;
  const [o, c, p, out] = (["openingBalance", "chargesAdded", "paymentsReceived", "outstandingBalance"] as const).map(
    (f) => mapping[f],
  );
  if (o !== undefined && c !== undefined && p !== undefined && out !== undefined) {
    totals = { rows: 0, opening: 0, charges: 0, payments: 0, outstanding: 0 };
    for (const row of read.rows) {
      const vals = [o, c, p, out].map((i) => parseMoney(row.cells[i] ?? ""));
      if (!vals.every((v) => v.ok)) continue;
      const [vo, vc, vp, vout] = vals.map((v) => (v.ok ? v.fils : 0)) as [number, number, number, number];
      totals.rows += 1;
      totals.opening += vo;
      totals.charges += vc;
      totals.payments += vp;
      totals.outstanding += vout;
    }
    if (scale !== 1) {
      totals.opening = Math.round(totals.opening / scale);
      totals.charges = Math.round(totals.charges / scale);
      totals.payments = Math.round(totals.payments / scale);
      totals.outstanding = Math.round(totals.outstanding / scale);
    }
  }

  const firstReadable = (field: Field, test: (v: string) => boolean) => {
    const pos = mapping[field];
    if (pos === undefined) return null;
    return columnValues[pos]!.find((v) => v.trim() !== "" && test(v.trim()))?.trim() ?? null;
  };
  return {
    rowCount: read.rows.length,
    kind: read.kind,
    delimiter: read.delimiter,
    encoding: read.encoding,
    amountMagnitude: sizes.length ? Math.round(sizes[Math.floor(sizes.length / 2)]! / scale) : null,
    paymentNegativeShare,
    dateEvidence,
    totals,
    examples: {
      amount: firstReadable("outstandingBalance", (v) => parseMoney(v).ok),
      date: firstReadable("dueDate", (v) => {
        const parts = v.split(/[/\-.]/);
        return parts.length === 3 && (Number(parts[1]) > 12 || Number(parts[0]) > 12);
      }) ?? firstReadable("dueDate", () => true),
      payment: firstReadable("paymentsReceived", (v) => {
        const m = parseMoney(v);
        return m.ok && m.fils !== 0;
      }),
    },
  };
}

/** How the file will be read after a person's decision on a stopped run, and whether the format changes for good. */
export function optionsAfterDecision(
  analysis: Analysis,
  action: "accept" | "convert",
): { options: FormatOptions; newFormat: boolean } {
  let options = { ...analysis.options };
  for (const change of analysis.changes) {
    if (change.risky && change.reading) options = { ...options, ...change.reading };
  }
  return { options, newFormat: action === "accept" };
}

/** True when every risky change can be converted rather than only accepted or rejected. */
export function canConvert(changes: readonly Change[]): boolean {
  const risky = changes.filter((c) => c.risky);
  return risky.length > 0 && risky.every((c) => c.actions.includes("convert"));
}

export function canAccept(changes: readonly Change[]): boolean {
  const risky = changes.filter((c) => c.risky);
  return risky.length > 0 && risky.every((c) => c.actions.includes("accept"));
}


/** The format version to save once a file's reading is decided. */
export function toAcceptedFormat(
  read: ReadResult,
  analysis: Analysis,
  version: number,
  options: FormatOptions,
): AcceptedFormat {
  return {
    version,
    columns: analysis.columns.map((c) => ({ position: c.position, header: c.header, field: c.field, signature: c.signature })),
    options,
    profile: profileFor(read, analysis.mapping, options),
  };
}
