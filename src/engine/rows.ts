import type { Account, Field } from "./fields.ts";
import { FIELDS } from "./fields.ts";
import type { RawRow } from "./read/types.ts";
import { parseDate, type DateOrder } from "./values/dates.ts";
import { parseDays, parseNationalId } from "./values/identity.ts";
import { formatFils, parseMoney, type AmountUnit } from "./values/money.ts";
import { parsePhone } from "./values/phone.ts";
import { cleanText, tidySpaces } from "./values/text.ts";

/** Field to column position. */
export type Mapping = Partial<Record<Field, number>>;

/** How to read this lender's values. Saved with each accepted format version. */
export interface FormatOptions {
  dateOrder: DateOrder;
  amountUnit: AmountUnit;
  /** +1: payments are written as positive amounts. -1: written as negatives. */
  paymentSign: 1 | -1;
}

export const DEFAULT_OPTIONS: FormatOptions = { dateOrder: "DMY", amountUnit: "aed", paymentSign: 1 };

export type Cells = Partial<Record<Field, string>>;

export interface Problem {
  field: Field | null;
  reason: string;
  rawCell: string;
}

export interface Repair {
  field: Field;
  note: string;
}

export type RowCheck =
  | { ok: true; account: Account; repairs: Repair[] }
  | { ok: false; problems: Problem[]; repairs: Repair[]; outstandingFils: number | null; accountRef: string | null };

export function mappedCells(row: RawRow, mapping: Mapping): Cells {
  const cells: Cells = {};
  for (const field of FIELDS) {
    const position = mapping[field];
    if (position !== undefined) cells[field] = row.cells[position] ?? "";
  }
  return cells;
}

/**
 * Checks and repairs one row. Harmless things (spaces, separators, currency labels, Arabic-Indic digits,
 * a dropped leading zero, brackets for negatives) are repaired and recorded. Anything that would need
 * a guess holds the row back with a plain reason and the raw cell.
 */
export function checkRow(cells: Cells, options: FormatOptions): RowCheck {
  const problems: Problem[] = [];
  const repairs: Repair[] = [];
  const raw = (f: Field) => cells[f] ?? "";
  const note = (field: Field, list: string[]) => list.forEach((n) => repairs.push({ field, note: n }));

  const ref = cleanText(raw("accountRef"));
  note("accountRef", ref.repairs);
  if (ref.value === null) problems.push({ field: "accountRef", reason: "the account reference is missing", rawCell: raw("accountRef") });

  const money = (field: "openingBalance" | "chargesAdded" | "paymentsReceived" | "outstandingBalance") => {
    const r = parseMoney(raw(field), options.amountUnit);
    if (!r.ok) {
      problems.push({ field, reason: `${r.reason}`, rawCell: raw(field) });
      return null;
    }
    note(field, r.repairs);
    return r.fils;
  };
  const opening = money("openingBalance");
  const charges = money("chargesAdded");
  const paymentsWritten = money("paymentsReceived");
  const outstanding = money("outstandingBalance");
  const payments = paymentsWritten === null ? null : paymentsWritten * options.paymentSign || 0;

  const due = parseDate(raw("dueDate"), options.dateOrder);
  if (!due.ok) problems.push({ field: "dueDate", reason: due.reason, rawCell: raw("dueDate") });
  else note("dueDate", due.repairs);

  const phone = parsePhone(raw("phone"));
  if (!phone.ok) problems.push({ field: "phone", reason: phone.reason, rawCell: raw("phone") });
  else note("phone", phone.repairs);

  const id = parseNationalId(raw("nationalId"));
  if (!id.ok) problems.push({ field: "nationalId", reason: id.reason, rawCell: raw("nationalId") });
  else note("nationalId", id.repairs);

  const dpd = parseDays(raw("daysPastDue"));
  if (!dpd.ok) problems.push({ field: "daysPastDue", reason: dpd.reason, rawCell: raw("daysPastDue") });
  else note("daysPastDue", dpd.repairs);

  const name = cleanText(raw("borrowerName"));
  note("borrowerName", name.repairs);
  const product = cleanText(raw("product"));
  const status = cleanText(raw("status"));

  if (outstanding !== null && outstanding < 0) {
    problems.push({ field: "outstandingBalance", reason: "the outstanding balance is negative", rawCell: raw("outstandingBalance") });
  }
  if (opening !== null && opening < 0) {
    problems.push({ field: "openingBalance", reason: "the opening balance is negative", rawCell: raw("openingBalance") });
  }
  if (opening !== null && charges !== null && payments !== null && outstanding !== null) {
    const expected = opening + charges - payments;
    if (expected !== outstanding) {
      problems.push({
        field: "outstandingBalance",
        reason: `opening + charges - payments is ${formatFils(expected)} but the outstanding balance says ${formatFils(outstanding)}`,
        rawCell: raw("outstandingBalance"),
      });
    }
  }

  if (problems.length > 0) {
    return { ok: false, problems, repairs, outstandingFils: outstanding, accountRef: ref.value };
  }
  return {
    ok: true,
    repairs,
    account: {
      accountRef: ref.value!,
      borrowerName: name.value,
      phone: phone.ok ? phone.value : null,
      nationalId: id.ok ? id.value : null,
      product: product.value,
      openingBalance: opening!,
      chargesAdded: charges!,
      paymentsReceived: payments!,
      outstandingBalance: outstanding!,
      dueDate: due.ok ? due.iso : "",
      daysPastDue: dpd.ok ? dpd.value : null,
      status: status.value,
    },
  };
}

export interface DuplicateMark {
  kind: "exact" | "conflict";
  /** The first row with this reference. */
  firstRow: number;
  /** Every row with this reference, for the explanation. */
  rows: number[];
}

/**
 * Finds references used more than once in a file. Identical repeats are exact duplicates (the first one loads);
 * repeats with different values are conflicts, and every row with that reference is held back.
 */
export function findDuplicates(rows: readonly RawRow[], mapping: Mapping): Map<number, DuplicateMark> {
  const refPosition = mapping.accountRef;
  const marks = new Map<number, DuplicateMark>();
  if (refPosition === undefined) return marks;
  const positions = FIELDS.map((f) => mapping[f]).filter((p): p is number => p !== undefined);
  const groups = new Map<string, Array<{ rowNumber: number; fingerprint: string }>>();
  for (const row of rows) {
    const ref = tidySpaces(row.cells[refPosition] ?? "");
    if (ref === "") continue;
    const fingerprint = positions.map((p) => tidySpaces(row.cells[p] ?? "")).join("\u0001");
    const group = groups.get(ref);
    if (group) group.push({ rowNumber: row.rowNumber, fingerprint });
    else groups.set(ref, [{ rowNumber: row.rowNumber, fingerprint }]);
  }
  for (const group of groups.values()) {
    if (group.length < 2) continue;
    const rowNumbers = group.map((g) => g.rowNumber);
    const same = group.every((g) => g.fingerprint === group[0]!.fingerprint);
    group.forEach((g, i) => {
      if (same && i === 0) return;
      marks.set(g.rowNumber, { kind: same ? "exact" : "conflict", firstRow: rowNumbers[0]!, rows: rowNumbers });
    });
  }
  return marks;
}

export function duplicateReason(ref: string, mark: DuplicateMark): string {
  const list = mark.rows.length > 4 ? `${mark.rows.slice(0, 4).join(", ")} and others` : mark.rows.join(", ");
  return `account ${ref} appears in rows ${list} with different values`;
}

export type Outcome = "added" | "updated" | "unchanged" | "held" | "duplicate";

const ACCOUNT_FIELDS = FIELDS;

/** What loading this account would do to the stored one, with the changed fields before and after. */
export function compareAccount(
  existing: Account | null,
  incoming: Account,
): { outcome: "added" | "updated" | "unchanged"; before: Partial<Account> | null; after: Partial<Account> } {
  if (!existing) return { outcome: "added", before: null, after: incoming };
  const before: Partial<Account> = {};
  const after: Partial<Account> = {};
  for (const f of ACCOUNT_FIELDS) {
    if (existing[f] !== incoming[f]) {
      (before as Record<string, unknown>)[f] = existing[f];
      (after as Record<string, unknown>)[f] = incoming[f];
    }
  }
  if (Object.keys(after).length === 0) return { outcome: "unchanged", before: null, after: {} };
  return { outcome: "updated", before, after };
}

/** Row-level decision without a database: used by the eval and by tests. */
export interface RowDecision {
  rowNumber: number;
  outcome: "ok" | "held" | "duplicate";
  check: RowCheck;
  reason: string | null;
}

export function decideRows(rows: readonly RawRow[], mapping: Mapping, options: FormatOptions): RowDecision[] {
  const dups = findDuplicates(rows, mapping);
  return rows.map((row) => decideRow(row, mapping, options, dups.get(row.rowNumber) ?? null));
}

export function decideRow(row: RawRow, mapping: Mapping, options: FormatOptions, dup: DuplicateMark | null): RowDecision {
  const check = checkRow(mappedCells(row, mapping), options);
  if (dup?.kind === "exact") return { rowNumber: row.rowNumber, outcome: "duplicate", check, reason: `same as row ${dup.firstRow}` };
  if (dup?.kind === "conflict") {
    const ref = tidySpaces(row.cells[mapping.accountRef!] ?? "");
    return { rowNumber: row.rowNumber, outcome: "held", check, reason: duplicateReason(ref, dup) };
  }
  if (!check.ok) return { rowNumber: row.rowNumber, outcome: "held", check, reason: check.problems[0]!.reason };
  return { rowNumber: row.rowNumber, outcome: "ok", check, reason: null };
}
