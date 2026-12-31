import { FIELD_LABELS, REQUIRED_FIELDS, type Field } from "./fields.ts";
import type { ColumnMatch, KnownColumn } from "./match/match.ts";
import { normalizeHeader } from "./match/headers.ts";
import type { FormatOptions } from "./rows.ts";
import type { SourceKind } from "./read/types.ts";
import type { DateOrderEvidence, DateOrder } from "./values/dates.ts";
import { formatFils } from "./values/money.ts";

/** What a file looked like as a whole. Kept with each run and each accepted format version. */
export interface FileProfile {
  rowCount: number;
  kind: SourceKind;
  delimiter: string | null;
  encoding: "utf-8" | "windows-1256" | null;
  /** Typical size of the opening and outstanding amounts as written, read as dirhams, in fils. */
  amountMagnitude: number | null;
  /** Share of non-zero payments written as negative numbers. */
  paymentNegativeShare: number | null;
  dateEvidence: DateOrderEvidence | null;
  /** Sums over rows where all four amounts could be read, with payments counted as written. */
  totals: { rows: number; opening: number; charges: number; payments: number; outstanding: number } | null;
  /** Non-personal example cells, to show old against new. */
  examples: { amount: string | null; date: string | null; payment: string | null };
}

export interface AcceptedFormat {
  version: number;
  columns: KnownColumn[];
  options: FormatOptions;
  profile: FileProfile;
}

export type ChangeKind =
  | "columns_reordered"
  | "header_renamed"
  | "column_added"
  | "column_removed"
  | "delimiter_changed"
  | "file_type_changed"
  | "encoding_changed"
  | "required_missing"
  | "amount_scale"
  | "date_order"
  | "payment_sign"
  | "row_count_drop"
  | "outstanding_jump";

export const RISKY_KINDS: ReadonlySet<ChangeKind> = new Set([
  "required_missing",
  "amount_scale",
  "date_order",
  "payment_sign",
  "row_count_drop",
  "outstanding_jump",
]);

export type ChangeAction = "accept" | "convert" | "reject";

export interface Change {
  kind: ChangeKind;
  risky: boolean;
  sentence: string;
  examples: Array<{ label: string; before: string; after: string }>;
  actions: ChangeAction[];
  /** How to read the file if a person accepts the change as the new format, or converts this file. */
  reading?: Partial<FormatOptions>;
}

export interface CurrentFile {
  columns: readonly ColumnMatch[];
  profile: FileProfile;
  observed: { dateOrder: DateOrder | null; paymentSign: 1 | -1 | null };
}

const DELIMITER_NAMES: Record<string, string> = { ",": "commas", ";": "semicolons", "\t": "tabs", "|": "pipes" };

/**
 * Sorts every difference from the lender's last accepted format into safe (carry on and record it)
 * or risky (stop before loading anything).
 */
export function compareWithPrevious(previous: AcceptedFormat | null, current: CurrentFile): Change[] {
  if (!previous) return [];
  const changes: Change[] = [];
  const prevByField = new Map<Field, KnownColumn>();
  for (const c of previous.columns) if (c.field) prevByField.set(c.field, c);
  const curByField = new Map<Field, ColumnMatch>();
  for (const c of current.columns) if (c.field) curByField.set(c.field, c);
  const prevHeaders = new Set(previous.columns.map((c) => normalizeHeader(c.header)));

  // Safe: structure.
  const sharedFields = [...curByField.keys()].filter((f) => prevByField.has(f));
  const prevOrder = [...sharedFields].sort((a, b) => prevByField.get(a)!.position - prevByField.get(b)!.position);
  const curOrder = [...sharedFields].sort((a, b) => curByField.get(a)!.position - curByField.get(b)!.position);
  if (prevOrder.join() !== curOrder.join()) {
    const moved = curOrder.filter((f, i) => prevOrder[i] !== f).slice(0, 3);
    changes.push({
      kind: "columns_reordered",
      risky: false,
      sentence: "The columns come in a different order.",
      examples: moved.map((f) => ({
        label: FIELD_LABELS[f],
        before: `column ${prevByField.get(f)!.position + 1}`,
        after: `column ${curByField.get(f)!.position + 1}`,
      })),
      actions: [],
    });
  }
  for (const f of sharedFields) {
    const before = prevByField.get(f)!.header;
    const after = curByField.get(f)!.header;
    if (normalizeHeader(before) !== normalizeHeader(after)) {
      changes.push({
        kind: "header_renamed",
        risky: false,
        sentence: `The "${before}" column is now called "${after}"; its values match.`,
        examples: [{ label: FIELD_LABELS[f], before, after }],
        actions: [],
      });
    }
  }
  for (const c of current.columns) {
    if (c.field === null && c.decision === "extra" && !prevHeaders.has(normalizeHeader(c.header))) {
      changes.push({
        kind: "column_added",
        risky: false,
        sentence: `A new column "${c.header}" was added; it is kept aside and not loaded.`,
        examples: [],
        actions: [],
      });
    }
  }
  for (const [f, col] of prevByField) {
    if (curByField.has(f)) continue;
    if (REQUIRED_FIELDS.includes(f)) {
      changes.push({
        kind: "required_missing",
        risky: true,
        sentence: `The ${FIELD_LABELS[f].toLowerCase()} column ("${col.header}") is missing, and no row can load without it.`,
        examples: [{ label: FIELD_LABELS[f], before: `"${col.header}" in column ${col.position + 1}`, after: "not in the file" }],
        actions: ["reject"],
      });
    } else {
      changes.push({
        kind: "column_removed",
        risky: false,
        sentence: `The optional "${col.header}" column is no longer sent; ${FIELD_LABELS[f].toLowerCase()} will be left empty.`,
        examples: [],
        actions: [],
      });
    }
  }

  const prevP = previous.profile;
  const curP = current.profile;
  if (prevP.kind !== curP.kind) {
    changes.push({
      kind: "file_type_changed",
      risky: false,
      sentence: `The file now comes as ${curP.kind.toUpperCase()} instead of ${prevP.kind.toUpperCase()}.`,
      examples: [],
      actions: [],
    });
  } else if (prevP.delimiter && curP.delimiter && prevP.delimiter !== curP.delimiter) {
    changes.push({
      kind: "delimiter_changed",
      risky: false,
      sentence: `Values are now separated by ${DELIMITER_NAMES[curP.delimiter] ?? curP.delimiter} instead of ${DELIMITER_NAMES[prevP.delimiter] ?? prevP.delimiter}.`,
      examples: [],
      actions: [],
    });
  }
  if (prevP.encoding && curP.encoding && prevP.encoding !== curP.encoding) {
    changes.push({
      kind: "encoding_changed",
      risky: false,
      sentence: `The text is now encoded as ${curP.encoding} instead of ${prevP.encoding}.`,
      examples: [],
      actions: [],
    });
  }

  // Risky: meaning.
  if (prevP.amountMagnitude && curP.amountMagnitude) {
    const ratio = curP.amountMagnitude / prevP.amountMagnitude;
    const ex = [{ label: "Typical amount", before: formatFils(prevP.amountMagnitude), after: formatFils(curP.amountMagnitude) }];
    if (ratio >= 30 && ratio <= 300) {
      const canConvert = previous.options.amountUnit === "aed";
      changes.push({
        kind: "amount_scale",
        risky: true,
        sentence: `Amounts are about ${Math.round(ratio)} times larger than last time, as if they were sent in fils instead of dirhams.`,
        examples: curP.examples.amount ? [...ex, { label: "Example cell", before: prevP.examples.amount ?? "", after: curP.examples.amount }] : ex,
        actions: canConvert ? ["convert", "accept", "reject"] : ["accept", "reject"],
        reading: canConvert ? { amountUnit: "fils" } : {},
      });
    } else if (ratio <= 1 / 30 && ratio >= 1 / 300) {
      const canConvert = previous.options.amountUnit === "fils";
      changes.push({
        kind: "amount_scale",
        risky: true,
        sentence: `Amounts are about ${Math.round(1 / ratio)} times smaller than last time, as if they were sent in dirhams instead of fils.`,
        examples: ex,
        actions: canConvert ? ["convert", "accept", "reject"] : ["accept", "reject"],
        reading: canConvert ? { amountUnit: "aed" } : {},
      });
    }
  }

  const observedOrder = current.observed.dateOrder;
  if (observedOrder && observedOrder !== previous.options.dateOrder && curByField.has("dueDate")) {
    const example = curP.examples.date ?? "";
    changes.push({
      kind: "date_order",
      risky: true,
      sentence:
        observedOrder === "MDY"
          ? "Dates now put the month before the day; read the old way, many would be impossible or wrong."
          : "Dates now put the day before the month; read the old way, many would be impossible or wrong.",
      examples: [{ label: "Due date", before: previous.options.dateOrder === "DMY" ? "day/month/year" : "month/day/year", after: `${example} (${observedOrder === "MDY" ? "month/day/year" : "day/month/year"})` }],
      actions: ["convert", "accept", "reject"],
      reading: { dateOrder: observedOrder },
    });
  }

  const observedSign = current.observed.paymentSign;
  if (observedSign !== null && observedSign !== previous.options.paymentSign && curByField.has("paymentsReceived")) {
    changes.push({
      kind: "payment_sign",
      risky: true,
      sentence:
        observedSign === -1
          ? "Payments are now written as negative numbers; read the old way, every payment would add to the debt."
          : "Payments are now written as positive numbers; read the old way, every payment would add to the debt.",
      examples: [{ label: "Payment", before: observedSign === -1 ? "positive, e.g. 500.00" : "negative, e.g. -500.00", after: curP.examples.payment ?? "" }],
      actions: ["convert", "accept", "reject"],
      reading: { paymentSign: observedSign },
    });
  }

  if (prevP.rowCount > 0 && curP.rowCount < prevP.rowCount * 0.5) {
    changes.push({
      kind: "row_count_drop",
      risky: true,
      sentence: `The file has ${curP.rowCount} rows where last time it had ${prevP.rowCount}, less than half.`,
      examples: [{ label: "Rows", before: String(prevP.rowCount), after: String(curP.rowCount) }],
      actions: ["accept", "reject"],
    });
  }

  const gap = outstandingGap(curP, observedSign ?? previous.options.paymentSign);
  if (gap) {
    changes.push({
      kind: "outstanding_jump",
      risky: true,
      sentence: `The outstanding total is ${formatFils(Math.abs(gap.difference))} ${gap.difference > 0 ? "more" : "less"} than opening balances, charges and payments explain (${gap.percent}%).`,
      examples: [
        { label: "Outstanding total last time", before: prevP.totals ? formatFils(prevP.totals.outstanding) : "unknown", after: formatFils(curP.totals!.outstanding) },
        { label: "Opening + charges - payments", before: "", after: formatFils(gap.explained) },
      ],
      actions: ["accept", "reject"],
    });
  }
  return changes;
}

/** Outstanding total against what opening + charges - payments explains, when the difference is large. */
export function outstandingGap(
  profile: FileProfile,
  paymentSign: 1 | -1,
): { difference: number; explained: number; percent: number } | null {
  const t = profile.totals;
  if (!t || t.rows < 10) return null;
  const explained = t.opening + t.charges - t.payments * paymentSign;
  const difference = t.outstanding - explained;
  const base = Math.max(Math.abs(t.outstanding), 1);
  if (Math.abs(difference) <= base * 0.05 || Math.abs(difference) < 100_00) return null;
  return { difference, explained, percent: Math.round((Math.abs(difference) / base) * 100) };
}
