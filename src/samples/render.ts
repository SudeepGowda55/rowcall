import type { Field } from "../engine/fields.ts";
import type { SynthAccount } from "./accounts.ts";
import type { Rng } from "./random.ts";
import { encodeWindows1256, writeXlsx, type XlsxCell } from "./xlsx-writer.ts";

export type ExtraKind = "branch" | "collector" | "notes" | "region" | "limit" | "segment" | "lastContact";

export interface LayoutColumn {
  field: Field | null;
  header: string;
  extra?: ExtraKind;
}

/** How one lender writes its file. Variants change a copy of this. */
export interface Layout {
  kind: "csv" | "xlsx" | "json";
  delimiter: string;
  encoding: "utf-8" | "windows-1256";
  bom: boolean;
  columns: LayoutColumn[];
  dateStyle: "DMY" | "MDY" | "ISO" | "NAMED";
  /** xlsx only: write dates as real date cells and amounts as number cells. */
  typedCells: boolean;
  amountStyle: "plain" | "thousands" | "aed";
  amountUnit: "aed" | "fils";
  paymentSign: 1 | -1;
  phoneStyle: "intl" | "local" | "spaced";
  idStyle: "dashed" | "digits";
  titleRows: string[];
  totalsRow: boolean;
  totalsLabel: string;
}

export type FaultKind =
  | "missing_ref"
  | "dup_conflict"
  | "bad_amount"
  | "bad_date"
  | "impossible_date"
  | "excel_phone"
  | "equation"
  | "negative_balance";

export type RepairKind = "spaces" | "thousands" | "aed_prefix" | "arabic_digits" | "dropped_zero" | "brackets";

export interface PlantedRow {
  account: SynthAccount;
  overrides: Partial<Record<Field, string>>;
  fault: FaultKind | null;
  repair: RepairKind | null;
  /** For an exact copy: index of the row it copies. */
  copyOf: number | null;
}

const MONTH_NAMES = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const ARABIC_DIGITS = "٠١٢٣٤٥٦٧٨٩";

export function toArabicDigits(s: string): string {
  return s.replace(/\d/g, (d) => ARABIC_DIGITS[Number(d)]!);
}

function group(n: string): string {
  return n.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
}

export function writeAmount(fils: number, layout: Layout, style = layout.amountStyle): string {
  if (layout.amountUnit === "fils") return String(fils);
  const sign = fils < 0 ? "-" : "";
  const abs = Math.abs(fils);
  const whole = String(Math.trunc(abs / 100));
  const frac = String(abs % 100).padStart(2, "0");
  if (style === "plain") return `${sign}${whole}.${frac}`;
  if (style === "thousands") return `${sign}${group(whole)}.${frac}`;
  return `${sign}AED ${group(whole)}.${frac}`;
}

export function writeDate(iso: string, style: Layout["dateStyle"]): string {
  const [y, m, d] = iso.split("-") as [string, string, string];
  if (style === "ISO") return iso;
  if (style === "DMY") return `${d}/${m}/${y}`;
  if (style === "MDY") return `${m}/${d}/${y}`;
  return `${d}-${MONTH_NAMES[Number(m) - 1]}-${y}`;
}

function writePhone(phone: string, style: Layout["phoneStyle"]): string {
  const local = phone.slice(4);
  if (style === "intl") return phone;
  if (style === "local") return `0${local}`;
  return `+971 ${local.slice(0, 2)} ${local.slice(2, 5)} ${local.slice(5)}`;
}

function writeId(id: string, style: Layout["idStyle"]): string {
  return style === "dashed" ? id : id.replace(/-/g, "");
}

function isoToSerial(iso: string): number {
  const [y, m, d] = iso.split("-").map(Number) as [number, number, number];
  return Math.round((Date.UTC(y, m - 1, d) - Date.UTC(1899, 11, 30)) / 86_400_000);
}

const BRANCHES = ["Dubai Marina", "Deira", "Al Quoz", "Sharjah", "Abu Dhabi", "Ajman"];
const NOTES = ["", "", "promised to pay", "asked for statement", "no answer", ""];
const REGIONS = ["North", "South", "Central"];
const SEGMENTS = ["Retail", "SME", "Salaried", "Self-employed"];

function extraValue(kind: ExtraKind, a: SynthAccount, rowIndex: number): string {
  const h = (a.accountRef.length * 31 + rowIndex * 7 + a.openingBalance) % 997;
  switch (kind) {
    case "branch":
      return BRANCHES[h % BRANCHES.length]!;
    case "collector":
      return `Agent ${(h % 40) + 1}`;
    case "notes":
      return NOTES[h % NOTES.length]!;
    case "region":
      return REGIONS[h % REGIONS.length]!;
    case "segment":
      return SEGMENTS[h % SEGMENTS.length]!;
    case "limit":
      return `${Math.ceil(a.openingBalance / 500_000) * 5000}.00`;
    case "lastContact":
      return `2026-${String((h % 12) + 1).padStart(2, "0")}-${String((h % 27) + 1).padStart(2, "0")}`;
  }
}

/** The cell a lender's system would write for one field, before any planted fault. */
export function cellFor(field: Field, a: SynthAccount, layout: Layout): string {
  switch (field) {
    case "accountRef":
      return a.accountRef;
    case "borrowerName":
      return a.borrowerName;
    case "phone":
      return writePhone(a.phone, layout.phoneStyle);
    case "nationalId":
      return writeId(a.nationalId, layout.idStyle);
    case "product":
      return a.product;
    case "openingBalance":
      return writeAmount(a.openingBalance, layout);
    case "chargesAdded":
      return writeAmount(a.chargesAdded, layout);
    case "paymentsReceived":
      return writeAmount(a.paymentsReceived * layout.paymentSign, layout);
    case "outstandingBalance":
      return writeAmount(a.outstandingBalance, layout);
    case "dueDate":
      return writeDate(a.dueDate, layout.dateStyle);
    case "daysPastDue":
      return String(a.daysPastDue);
    case "status":
      return a.status;
  }
}

function typedCell(field: Field | null, text: string, a: SynthAccount, layout: Layout, overridden: boolean): XlsxCell {
  if (!layout.typedCells || overridden || field === null) return { kind: "text", text };
  if (field === "dueDate") return { kind: "date", serial: isoToSerial(a.dueDate) };
  if (["openingBalance", "chargesAdded", "paymentsReceived", "outstandingBalance", "daysPastDue"].includes(field)) {
    return { kind: "number", text: text.replace(/[^\d.\-]/g, "") };
  }
  return { kind: "text", text };
}

export interface Rendered {
  bytes: Uint8Array;
  /** Row number in the file of the first data row. */
  firstDataRow: number;
  /** The total of the outstanding column as the lender's own system would sum it. */
  lenderOutstandingTotal: number;
  extension: "csv" | "xlsx" | "json";
}

function csvEscape(value: string, delimiter: string): string {
  return /["\r\n]/.test(value) || value.includes(delimiter) ? `"${value.replace(/"/g, '""')}"` : value;
}

/** Writes the rows in the layout's file type. */
export function render(rows: readonly PlantedRow[], layout: Layout, rng: Rng): Rendered {
  const textRows = rows.map((r, i) =>
    layout.columns.map((c) =>
      c.field ? (r.overrides[c.field] ?? cellFor(c.field, r.account, layout)) : extraValue(c.extra ?? "notes", r.account, i),
    ),
  );
  const header = layout.columns.map((c) => c.header);
  const lenderOutstandingTotal = rows.reduce((s, r) => s + r.account.outstandingBalance, 0);
  const sums = (field: Field) => {
    if (field === "paymentsReceived") return rows.reduce((s, r) => s + r.account.paymentsReceived * layout.paymentSign, 0);
    return rows.reduce((s, r) => s + (r.account[field as "openingBalance"] as number), 0);
  };
  const labelAt = Math.max(0, layout.columns.findIndex((c) => c.field === null || !/Balance|Added|Received/.test(c.field)));
  const totals = layout.columns.map((c, i) => {
    if (c.field && ["openingBalance", "chargesAdded", "paymentsReceived", "outstandingBalance"].includes(c.field)) {
      return writeAmount(sums(c.field), layout);
    }
    return i === labelAt ? layout.totalsLabel : "";
  });

  if (layout.kind === "json") {
    const keys = header;
    const accounts = textRows.map((cells) => Object.fromEntries(keys.map((k, i) => [k, cells[i] ?? ""])));
    const pageSize = 100;
    const totalPages = Math.max(1, Math.ceil(accounts.length / pageSize));
    const pages = Array.from({ length: totalPages }, (_, p) => ({
      page: p + 1,
      totalPages,
      accounts: accounts.slice(p * pageSize, (p + 1) * pageSize),
      ...(p === totalPages - 1 && layout.totalsRow ? { totalOutstanding: writeAmount(lenderOutstandingTotal, layout) } : {}),
    }));
    const json = JSON.stringify({ source: "mock lender API (synthetic)", pages });
    return { bytes: new TextEncoder().encode(json), firstDataRow: 2, lenderOutstandingTotal, extension: "json" };
  }

  const titleLines = layout.titleRows.length > 0 ? [...layout.titleRows, ""] : [];
  const firstDataRow = titleLines.length + 2;

  if (layout.kind === "xlsx") {
    const sheet: XlsxCell[][] = [
      ...titleLines.map((t) => (t === "" ? [] : [{ kind: "text" as const, text: t }])),
      header.map((h) => ({ kind: "text" as const, text: h })),
      ...rows.map((r, i) =>
        layout.columns.map((c, j) =>
          typedCell(c.field, textRows[i]![j]!, r.account, layout, c.field !== null && r.overrides[c.field] !== undefined),
        ),
      ),
    ];
    if (layout.totalsRow) {
      sheet.push(
        totals.map((t, i): XlsxCell => {
          if (t === "") return null;
          if (i === labelAt || !layout.typedCells) return { kind: "text", text: t };
          return { kind: "number", text: t.replace(/[^\d.\-]/g, "") };
        }),
      );
    }
    return { bytes: writeXlsx(sheet), firstDataRow, lenderOutstandingTotal, extension: "xlsx" };
  }

  const d = layout.delimiter;
  const lines = [
    ...titleLines,
    header.map((h) => csvEscape(h, d)).join(d),
    ...textRows.map((cells) => cells.map((c) => csvEscape(c, d)).join(d)),
  ];
  if (layout.totalsRow) lines.push(totals.map((c) => csvEscape(c, d)).join(d));
  const eol = rng.chance(0.5) ? "\r\n" : "\n";
  const text = lines.join(eol) + eol;
  let bytes: Uint8Array = layout.encoding === "windows-1256" ? encodeWindows1256(text) : new TextEncoder().encode(text);
  if (layout.bom && layout.encoding === "utf-8") {
    const withBom = new Uint8Array(bytes.length + 3);
    withBom.set([0xef, 0xbb, 0xbf]);
    withBom.set(bytes, 3);
    bytes = withBom;
  }
  return { bytes, firstDataRow, lenderOutstandingTotal, extension: "csv" };
}
