import type { Field } from "../engine/fields.ts";
import { MONEY_FIELDS } from "../engine/fields.ts";
import { firstMonth, nextMonth, type LenderSlug, type SynthAccount } from "./accounts.ts";
import { hashSeed, Rng } from "./random.ts";
import {
  render,
  toArabicDigits,
  writeAmount,
  writeDate,
  type ExtraKind,
  type FaultKind,
  type Layout,
  type LayoutColumn,
  type PlantedRow,
  type RepairKind,
} from "./render.ts";

export type { FaultKind, RepairKind, Layout } from "./render.ts";

/** Each lender's usual way of writing its file. */
export function houseLayout(lender: LenderSlug): Layout {
  const cols = (headers: Array<[Field, string]>): LayoutColumn[] => headers.map(([field, header]) => ({ field, header }));
  if (lender === "alder") {
    return {
      kind: "csv", delimiter: ",", encoding: "utf-8", bom: false,
      columns: cols([
        ["accountRef", "Account No"], ["borrowerName", "Customer Name"], ["phone", "Mobile"], ["nationalId", "Emirates ID"],
        ["product", "Product"], ["openingBalance", "Opening Balance"], ["chargesAdded", "Charges"], ["paymentsReceived", "Payments"],
        ["outstandingBalance", "Outstanding"], ["dueDate", "Due Date"], ["daysPastDue", "DPD"], ["status", "Status"],
      ]),
      dateStyle: "DMY", typedCells: false, amountStyle: "thousands", amountUnit: "aed", paymentSign: 1,
      phoneStyle: "intl", idStyle: "dashed", titleRows: [], totalsRow: false, totalsLabel: "Total",
    };
  }
  if (lender === "birch") {
    return {
      kind: "xlsx", delimiter: ",", encoding: "utf-8", bom: false,
      columns: cols([
        ["accountRef", "Loan ID"], ["borrowerName", "Borrower"], ["nationalId", "National ID"], ["phone", "Phone Number"],
        ["product", "Facility Type"], ["openingBalance", "Original Amount"], ["chargesAdded", "Fees"], ["paymentsReceived", "Amount Paid"],
        ["outstandingBalance", "Balance Due"], ["dueDate", "Next Due Date"], ["daysPastDue", "Days Overdue"], ["status", "Account Status"],
      ]),
      dateStyle: "DMY", typedCells: true, amountStyle: "plain", amountUnit: "aed", paymentSign: 1,
      phoneStyle: "local", idStyle: "digits",
      titleRows: ["Lender Birch - monthly placement file", "Synthetic data for a demo"],
      totalsRow: true, totalsLabel: "Total",
    };
  }
  return {
    kind: "csv", delimiter: ";", encoding: "utf-8", bom: true,
    columns: cols([
      ["accountRef", "رقم الحساب"], ["borrowerName", "اسم العميل"], ["phone", "رقم الجوال"], ["nationalId", "رقم الهوية"],
      ["product", "المنتج"], ["openingBalance", "الرصيد الافتتاحي"], ["chargesAdded", "الرسوم"], ["paymentsReceived", "المدفوعات"],
      ["outstandingBalance", "الرصيد المستحق"], ["dueDate", "تاريخ الاستحقاق"], ["daysPastDue", "أيام التأخير"], ["status", "الحالة"],
    ]),
    dateStyle: "ISO", typedCells: false, amountStyle: "aed", amountUnit: "aed", paymentSign: 1,
    phoneStyle: "spaced", idStyle: "dashed", titleRows: [], totalsRow: false, totalsLabel: "المجموع",
  };
}

/**
 * Header names the generator renames columns to. Written separately from the engine's synonym list, so some
 * of them are not in it on purpose. The held-out pool is only used for the held-out set.
 */
export const ALIASES: Record<Field, string[]> = {
  accountRef: ["Account Number", "Acct Ref", "Contract Ref", "Agreement No", "Facility Reference", "Ref Code"],
  borrowerName: ["Client Name", "Full Name", "Debtor", "Obligor Name", "Customer"],
  phone: ["Mobile No", "Contact Number", "Cell", "Phone 1", "MSISDN"],
  nationalId: ["EID", "ID Number", "Emirates ID No", "Identity No", "Civil ID"],
  product: ["Product Type", "Portfolio", "Facility", "Loan Type"],
  openingBalance: ["Original Balance", "Principal", "Sanctioned Amount", "Opening Amt", "Disbursed"],
  chargesAdded: ["Fees & Charges", "Late Fees", "Charges Added", "Penalties", "Other Charges"],
  paymentsReceived: ["Paid To Date", "Collections", "Total Paid", "Repayments", "Payments Recd"],
  outstandingBalance: ["Total Due", "Current Balance", "O/S Balance", "Balance Outstanding", "Amount Owed"],
  dueDate: ["Payment Due", "Due On", "Next Instalment Date", "Maturity Date", "Due Dt"],
  daysPastDue: ["Days Past Due", "Overdue Days", "Delinquency Days", "Days Late", "Arrears Days"],
  status: ["Account Status", "Stage", "Bucket", "Delinquency Status", "State"],
};

export const HELD_OUT_ALIASES: Record<Field, string[]> = {
  accountRef: ["Loan Account", "Customer Ref", "Deal No", "Acc #"],
  borrowerName: ["Name of Borrower", "Primary Holder", "Account Holder"],
  phone: ["Mob", "Contact Mobile", "Primary Phone"],
  nationalId: ["EIDA No", "National ID No.", "ID"],
  product: ["Scheme", "Product Name"],
  openingBalance: ["Loan Amount Disbursed", "Initial Balance", "Original Principal"],
  chargesAdded: ["Charges Levied", "Fee Amount", "Penal Charges"],
  paymentsReceived: ["Amount Received", "Recovered", "Cumulative Payments"],
  outstandingBalance: ["Net Outstanding", "Closing Balance", "Exposure"],
  dueDate: ["Instalment Due Date", "Due By", "EMI Date"],
  daysPastDue: ["Overdue (days)", "No. of Days Overdue", "Ageing"],
  status: ["Recovery Status", "Classification", "Account Stage"],
};

const ARABIC_HEADERS: Record<Field, string[]> = {
  accountRef: ["رقم الحساب", "رقم العقد", "مرجع الحساب"],
  borrowerName: ["اسم العميل", "اسم المقترض", "الاسم الكامل"],
  phone: ["رقم الجوال", "الهاتف المتحرك", "رقم الهاتف"],
  nationalId: ["رقم الهوية", "الهوية الإماراتية", "رقم الهوية الوطنية"],
  product: ["المنتج", "نوع التمويل"],
  openingBalance: ["الرصيد الافتتاحي", "المبلغ الأصلي", "أصل المبلغ"],
  chargesAdded: ["الرسوم", "الرسوم والغرامات", "الرسوم المضافة"],
  paymentsReceived: ["المدفوعات", "المبلغ المسدد", "إجمالي المدفوع"],
  outstandingBalance: ["الرصيد المستحق", "المبلغ المستحق", "الرصيد القائم"],
  dueDate: ["تاريخ الاستحقاق", "تاريخ السداد القادم"],
  daysPastDue: ["أيام التأخير", "عدد أيام التأخر"],
  status: ["الحالة", "حالة الحساب"],
};

const ENGLISH_HEADERS: Record<Field, string> = {
  accountRef: "Account Number", borrowerName: "Customer Name", phone: "Mobile Number", nationalId: "National ID",
  product: "Product", openingBalance: "Opening Balance", chargesAdded: "Charges", paymentsReceived: "Payments Received",
  outstandingBalance: "Outstanding Balance", dueDate: "Due Date", daysPastDue: "Days Past Due", status: "Status",
};

const EXTRA_HEADERS: Record<ExtraKind, string> = {
  branch: "Branch", collector: "Collector", notes: "Notes", region: "Region", limit: "Credit Limit", segment: "Segment",
  lastContact: "Last Contact Date",
};

export type ChangeKindName =
  | "columns_reordered" | "header_renamed" | "column_added" | "column_removed" | "delimiter_changed"
  | "file_type_changed" | "encoding_changed" | "required_missing" | "amount_scale" | "date_order"
  | "payment_sign" | "row_count_drop" | "outstanding_jump";

export type Decision = "load" | "convert" | "accept" | "reject";

export interface VariantSpec {
  name: string;
  description: string;
  risky: ChangeKindName[];
  safe: ChangeKindName[];
  decision: Decision;
  apply: (layout: Layout, rng: Rng, ctx: { lender: LenderSlug; aliases: Record<Field, string[]> }) => Layout;
  rows?: (accounts: SynthAccount[], rng: Rng) => SynthAccount[];
}

function renameColumns(layout: Layout, rng: Rng, pool: Record<Field, string[]>, count: number): Layout {
  const picks = rng.sample(layout.columns.length, count);
  return {
    ...layout,
    columns: layout.columns.map((c, i) => {
      if (!picks.includes(i) || !c.field) return c;
      const options = pool[c.field].filter((h) => h.toLowerCase() !== c.header.toLowerCase());
      return { ...c, header: rng.pick(options) };
    }),
  };
}

function addExtras(layout: Layout, rng: Rng, count: number): Layout {
  const kinds = rng.shuffle(["branch", "collector", "notes", "region", "limit", "segment", "lastContact"] as ExtraKind[]).slice(0, count);
  const columns = layout.columns.slice();
  for (const kind of kinds) columns.splice(rng.int(1, columns.length), 0, { field: null, header: EXTRA_HEADERS[kind], extra: kind });
  return { ...layout, columns };
}

function dropColumn(layout: Layout, fields: Field[], rng: Rng): Layout {
  const target = rng.pick(fields);
  return { ...layout, columns: layout.columns.filter((c) => c.field !== target) };
}

/** The variants. Written before the engine was tuned against them, and not changed to suit it. */
export const VARIANTS: VariantSpec[] = [
  { name: "clean", description: "Same format as last time.", risky: [], safe: [], decision: "load", apply: (l) => l },
  {
    name: "reordered", description: "Columns in a different order.", risky: [], safe: ["columns_reordered"], decision: "load",
    apply: (l, rng) => ({ ...l, columns: rng.shuffle(l.columns) }),
  },
  {
    name: "renamed", description: "Two or three headers renamed.", risky: [], safe: ["header_renamed"], decision: "load",
    apply: (l, rng, ctx) => renameColumns(l, rng, ctx.aliases, rng.int(2, 3)),
  },
  {
    name: "renamed-opaque", description: "One header replaced by a meaningless name; the values are unchanged.",
    risky: [], safe: ["header_renamed"], decision: "load",
    apply: (l, rng) => {
      const i = rng.int(0, l.columns.length - 1);
      return { ...l, columns: l.columns.map((c, j) => (j === i ? { ...c, header: rng.pick(["Column 7", "Field G", "Unnamed: 4", "COL_H", "Data 2"]) } : c)) };
    },
  },
  {
    name: "extra-column", description: "One or two new columns added.", risky: [], safe: ["column_added"], decision: "load",
    apply: (l, rng) => addExtras(l, rng, rng.int(1, 2)),
  },
  {
    name: "delimiter", description: "Values separated by a different character.", risky: [], safe: ["delimiter_changed"], decision: "load",
    apply: (l, rng) =>
      l.kind === "xlsx"
        ? { ...l, kind: "csv", typedCells: false, delimiter: rng.pick([",", ";", "\t", "|"]) }
        : { ...l, delimiter: rng.pick([",", ";", "\t", "|"].filter((d) => d !== l.delimiter)) },
  },
  {
    name: "arabic-headers", description: "Headers in Arabic (or in English for a lender that used Arabic).",
    risky: [], safe: ["header_renamed"], decision: "load",
    apply: (l, rng) => ({
      ...l,
      columns: l.columns.map((c) => {
        if (!c.field) return c;
        if (/[\u0600-\u06FF]/.test(c.header)) return { ...c, header: ENGLISH_HEADERS[c.field] };
        return { ...c, header: rng.pick(ARABIC_HEADERS[c.field]) };
      }),
    }),
  },
  {
    name: "title-rows", description: "A report title and date above the header.", risky: [], safe: [], decision: "load",
    apply: (l) => ({ ...l, titleRows: ["Monthly account placement", "Report date: 2026-04-01", "Synthetic data"] }),
  },
  {
    name: "totals-row", description: "A totals row at the bottom (or none, if there was one).", risky: [], safe: [], decision: "load",
    apply: (l) => ({ ...l, totalsRow: !l.totalsRow }),
  },
  {
    name: "windows-1256", description: "Saved as Windows-1256 with Arabic headers, as older Arabic Excel does.",
    risky: [], safe: ["encoding_changed", "header_renamed"], decision: "load",
    apply: (l, rng) => ({
      ...l, kind: "csv", typedCells: false, encoding: "windows-1256", bom: false,
      columns: l.columns.map((c) => (c.field ? { ...c, header: rng.pick(ARABIC_HEADERS[c.field]) } : c)),
    }),
  },
  {
    name: "bom", description: "A byte order mark added or removed.", risky: [], safe: [], decision: "load",
    apply: (l) => (l.kind === "csv" ? { ...l, bom: !l.bom } : { ...l, kind: "csv", typedCells: false, bom: true }),
  },
  {
    name: "combo", description: "Reordered, two headers renamed and a column added.",
    risky: [], safe: ["columns_reordered", "header_renamed", "column_added"], decision: "load",
    apply: (l, rng, ctx) => addExtras(renameColumns({ ...l, columns: rng.shuffle(l.columns) }, rng, ctx.aliases, 2), rng, 1),
  },
  {
    name: "optional-dropped", description: "An optional column no longer sent.", risky: [], safe: ["column_removed"], decision: "load",
    apply: (l, rng) => dropColumn(l, ["status", "product", "daysPastDue"], rng),
  },
  {
    name: "api-pages", description: "Sent through the paged API instead of a file.", risky: [], safe: ["file_type_changed"], decision: "load",
    apply: (l) => ({
      ...l, kind: "json", typedCells: false, titleRows: [], totalsRow: true,
      columns: l.columns.map((c) => (c.field ? { ...c, header: ENGLISH_HEADERS[c.field].toLowerCase().replace(/ /g, "_") } : c)),
    }),
  },
  {
    name: "dates-as-text", description: "Dates written as 25-Mar-2026 text.", risky: [], safe: [], decision: "load",
    apply: (l) => ({ ...l, dateStyle: "NAMED", typedCells: false }),
  },
  {
    name: "required-dropped", description: "A required column is missing.", risky: ["required_missing"], safe: [], decision: "reject",
    apply: (l, rng) => dropColumn(l, ["outstandingBalance", "accountRef", "openingBalance", "paymentsReceived"], rng),
  },
  {
    name: "unit-fils", description: "Amounts sent as whole fils instead of dirhams.", risky: ["amount_scale"], safe: [], decision: "convert",
    apply: (l) => ({ ...l, amountUnit: "fils" }),
  },
  {
    name: "date-swap", description: "Dates written month first.", risky: ["date_order"], safe: [], decision: "convert",
    apply: (l) => ({ ...l, dateStyle: "MDY", typedCells: false }),
  },
  {
    name: "payment-sign", description: "Payments written as negative numbers.", risky: ["payment_sign"], safe: [], decision: "convert",
    apply: (l) => ({ ...l, paymentSign: -1 }),
  },
  {
    name: "row-drop", description: "Only about a third of the usual rows.", risky: ["row_count_drop"], safe: [], decision: "accept",
    apply: (l) => l,
    rows: (accounts, rng) => accounts.filter(() => rng.chance(0.35)),
  },
  {
    name: "outstanding-inflated", description: "Outstanding includes amounts that charges and payments do not explain.",
    risky: ["outstanding_jump"], safe: [], decision: "reject",
    apply: (l) => l,
    rows: (accounts) => accounts.map((a) => ({ ...a, outstandingBalance: Math.round(a.outstandingBalance * 1.25) })),
  },
];

export interface AnswerKey {
  file: string;
  lender: LenderSlug;
  variant: string;
  description: string;
  columns: Array<{ header: string; field: Field | null }>;
  rows: number;
  /** Rows that must be held back. */
  bad: Array<{ rowNumber: number; fault: FaultKind }>;
  /** Exact copies of an earlier row: counted as duplicates, not loaded twice. */
  duplicates: Array<{ rowNumber: number; of: number }>;
  /** Rows with a harmless fault that should be repaired and loaded. */
  repaired: Array<{ rowNumber: number; repair: RepairKind }>;
  risky: ChangeKindName[];
  safe: ChangeKindName[];
  decision: Decision;
  lenderOutstandingTotal: number;
}

export interface GeneratedFile {
  name: string;
  bytes: Uint8Array;
  key: AnswerKey;
}

const BAD_AMOUNTS = ["N/A", "12,34x.00", "--", "1.234.56", "TBD"];
const BAD_DATES = ["TBC", "pending", "not set", "?"];

function impossibleDate(style: Layout["dateStyle"], rng: Rng): string {
  const [m, d] = rng.pick([[2, 30], [2, 31], [4, 31], [6, 31], [9, 31], [11, 31]] as const);
  const iso = `2026-${String(m).padStart(2, "0")}-${d}`;
  if (style === "NAMED") return `${d}-${["Feb", "Apr", "Jun", "Sep", "Nov"][[2, 4, 6, 9, 11].indexOf(m)]}-2026`;
  return writeDate(iso, style);
}

/** Plants row faults and harmless repairs, each recorded. The rest of the rows are valid. */
function plant(accounts: SynthAccount[], layout: Layout, rng: Rng): PlantedRow[] {
  const rows: PlantedRow[] = accounts.map((a) => ({ account: { ...a }, overrides: {}, fault: null, repair: null, copyOf: null }));
  const has = (f: Field) => layout.columns.some((c) => c.field === f);
  const faults: FaultKind[] = ["missing_ref", "bad_amount", "bad_date", "impossible_date", "excel_phone", "equation", "negative_balance"];
  const repairs: RepairKind[] = ["spaces", "thousands", "aed_prefix", "arabic_digits", "dropped_zero", "brackets"];
  const jobs: Array<FaultKind | RepairKind> = [];
  for (const f of faults) for (let i = rng.int(1, 2); i > 0; i--) jobs.push(f);
  for (const r of repairs) for (let i = rng.int(1, 2); i > 0; i--) jobs.push(r);
  const targets = rng.sample(rows.length, jobs.length);

  jobs.forEach((job, j) => {
    const row = rows[targets[j]!];
    if (!row) return;
    const a = row.account;
    switch (job) {
      case "missing_ref":
        if (!has("accountRef")) return;
        row.overrides.accountRef = "";
        break;
      case "bad_amount": {
        const field = rng.pick(MONEY_FIELDS.filter(has));
        if (!field) return;
        row.overrides[field] = rng.pick(BAD_AMOUNTS);
        break;
      }
      case "bad_date":
        if (!has("dueDate")) return;
        row.overrides.dueDate = rng.pick(BAD_DATES);
        break;
      case "impossible_date":
        if (!has("dueDate")) return;
        // Excel date cells cannot hold an impossible date, so the lender's system writes it as text.
        row.overrides.dueDate = impossibleDate(layout.typedCells ? "DMY" : layout.dateStyle, rng);
        break;
      case "excel_phone":
        if (!has("phone")) return;
        row.overrides.phone = `9.715${rng.int(0, 9)}${rng.int(1, 9)}E+11`;
        break;
      case "equation":
        if (!has("outstandingBalance")) return;
        a.outstandingBalance += rng.int(100, 50_000);
        break;
      case "negative_balance": {
        const extra = rng.int(1_000, 200_000);
        a.paymentsReceived = a.openingBalance + a.chargesAdded + extra;
        a.outstandingBalance = -extra;
        break;
      }
      case "spaces":
        if (!has("borrowerName")) return;
        row.overrides.borrowerName = `  ${a.borrowerName.replace(" ", "  ")} `;
        break;
      case "thousands":
        if (layout.amountUnit === "fils" || !has("openingBalance") || a.openingBalance < 100_000) return;
        row.overrides.openingBalance = writeAmount(a.openingBalance, layout, "thousands");
        break;
      case "aed_prefix":
        if (layout.amountUnit === "fils" || !has("outstandingBalance")) return;
        row.overrides.outstandingBalance = writeAmount(a.outstandingBalance, layout, "aed");
        break;
      case "arabic_digits":
        // Windows-1256 has no Arabic-Indic digits, so such a file could not carry this repair.
        if (!has("daysPastDue") || layout.encoding === "windows-1256") return;
        row.overrides.daysPastDue = toArabicDigits(String(a.daysPastDue));
        break;
      case "dropped_zero":
        if (!has("phone")) return;
        row.overrides.phone = a.phone.slice(4);
        break;
      case "brackets": {
        if (layout.amountUnit === "fils" || !has("chargesAdded")) return;
        const refund = Math.min(rng.int(500, 5_000), Math.max(0, a.outstandingBalance));
        if (refund === 0) return;
        // The refund is never larger than the balance, so the balance stays at or above zero.
        a.chargesAdded = -refund;
        a.outstandingBalance = a.openingBalance + a.chargesAdded - a.paymentsReceived;
        row.overrides.chargesAdded = `(${writeAmount(refund, layout, layout.amountStyle === "aed" ? "thousands" : layout.amountStyle)})`;
        break;
      }
    }
    if ((faults as string[]).includes(job)) row.fault = job as FaultKind;
    else row.repair = job as RepairKind;
  });

  // Conflicting duplicates: a second row with the same reference and different values.
  const clean = rows.map((r, i) => i).filter((i) => rows[i]!.fault === null && rows[i]!.repair === null);
  const pickedClean = rng.shuffle(clean);
  const conflicts = rng.int(1, 2);
  for (let k = 0; k < conflicts && has("accountRef"); k++) {
    const i = pickedClean.pop();
    if (i === undefined) break;
    const original = rows[i]!;
    const copy = { ...original.account };
    const change = Math.min(rng.int(1_000, 20_000), copy.outstandingBalance);
    copy.paymentsReceived += change;
    copy.outstandingBalance = copy.openingBalance + copy.chargesAdded - copy.paymentsReceived;
    copy.daysPastDue += 1;
    original.fault = "dup_conflict";
    rows.splice(rng.int(i + 1, rows.length), 0, { account: copy, overrides: {}, fault: "dup_conflict", repair: null, copyOf: null });
  }
  // Exact duplicates.
  const exact = rng.int(1, 2);
  for (let k = 0; k < exact; k++) {
    const i = pickedClean.pop();
    if (i === undefined) break;
    const index = rows.findIndex((r) => r.account.accountRef === accounts[i]?.accountRef && r.fault === null);
    if (index < 0) continue;
    const original = rows[index]!;
    rows.splice(rng.int(index + 1, rows.length), 0, { ...original, account: { ...original.account }, overrides: { ...original.overrides }, copyOf: -1 });
  }
  return rows;
}

export interface FileRequest {
  lender: LenderSlug;
  variant: string;
  seed: number;
  heldOut?: boolean;
}

function baseRng(seed: number, lender: LenderSlug): Rng {
  return new Rng(hashSeed("book", seed, lender));
}

/** The lender's first file: the house format, with the usual planted faults. */
export function generateBaseFile(lender: LenderSlug, seed: number, count?: number): GeneratedFile {
  const rng = baseRng(seed, lender);
  const n = rng.int(150, 320);
  const accounts = firstMonth(rng, lender, count ?? n);
  const layout = houseLayout(lender);
  const name = count ? `${lender}-month1-${count}` : `${lender}-month1`;
  return build(name, lender, "base", "The lender's usual file.", accounts, layout, rng.fork(1), [], [], "load");
}

/** The next month's file with one variant applied. */
export function generateVariantFile(req: FileRequest): GeneratedFile {
  const spec = VARIANTS.find((v) => v.name === req.variant);
  if (!spec) throw new Error(`Unknown variant ${req.variant}`);
  const rng = baseRng(req.seed, req.lender);
  const month1 = firstMonth(rng, req.lender, rng.int(150, 320));
  const vrng = new Rng(hashSeed("variant", req.seed, req.lender, req.variant));
  let accounts = nextMonth(vrng, req.lender, month1);
  if (spec.rows) accounts = spec.rows(accounts, vrng);
  const aliases = req.heldOut
    ? (Object.fromEntries(Object.entries(ALIASES).map(([f, list]) => [f, [...list, ...HELD_OUT_ALIASES[f as Field]]])) as Record<Field, string[]>)
    : ALIASES;
  const house = houseLayout(req.lender);
  const layout = spec.apply(house, vrng, { lender: req.lender, aliases });
  // Leaving Excel for a text file is a change of file type; delimiter and encoding had no meaning before it.
  const safe: ChangeKindName[] =
    house.kind !== layout.kind
      ? [...new Set([...spec.safe.filter((k) => k !== "delimiter_changed" && k !== "encoding_changed"), "file_type_changed" as const])]
      : spec.safe;
  return build(`${req.lender}-${spec.name}`, req.lender, spec.name, spec.description, accounts, layout, vrng.fork(2), spec.risky, safe, spec.decision);
}

function build(
  name: string,
  lender: LenderSlug,
  variant: string,
  description: string,
  accounts: SynthAccount[],
  layout: Layout,
  rng: Rng,
  risky: ChangeKindName[],
  safe: ChangeKindName[],
  decision: Decision,
): GeneratedFile {
  const rows = plant(accounts, layout, rng);
  const rendered = render(rows, layout, rng);
  const at = (i: number) => rendered.firstDataRow + i;
  const firstSeen = new Map<string, number>();
  const duplicates: AnswerKey["duplicates"] = [];
  rows.forEach((r, i) => {
    if (r.copyOf !== null) duplicates.push({ rowNumber: at(i), of: firstSeen.get(r.account.accountRef) ?? -1 });
    else if (!firstSeen.has(r.account.accountRef)) firstSeen.set(r.account.accountRef, at(i));
  });
  const key: AnswerKey = {
    file: `${name}.${rendered.extension}`,
    lender,
    variant,
    description,
    columns: layout.columns.map((c) => ({ header: c.header, field: c.field })),
    rows: rows.length,
    bad: rows.flatMap((r, i) => (r.fault ? [{ rowNumber: at(i), fault: r.fault }] : [])),
    duplicates,
    repaired: rows.flatMap((r, i) => (r.repair && !r.fault && r.copyOf === null ? [{ rowNumber: at(i), repair: r.repair }] : [])),
    risky,
    safe,
    decision,
    lenderOutstandingTotal: rendered.lenderOutstandingTotal,
  };
  return { name: key.file, bytes: rendered.bytes, key };
}

