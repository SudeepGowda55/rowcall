/** The canonical account row every lender file is loaded into. */
export const FIELDS = [
  "accountRef",
  "borrowerName",
  "phone",
  "nationalId",
  "product",
  "openingBalance",
  "chargesAdded",
  "paymentsReceived",
  "outstandingBalance",
  "dueDate",
  "daysPastDue",
  "status",
] as const;

export type Field = (typeof FIELDS)[number];

/** A file without one of these cannot be loaded. */
export const REQUIRED_FIELDS: readonly Field[] = [
  "accountRef",
  "borrowerName",
  "openingBalance",
  "chargesAdded",
  "paymentsReceived",
  "outstandingBalance",
  "dueDate",
];

export const MONEY_FIELDS = [
  "openingBalance",
  "chargesAdded",
  "paymentsReceived",
  "outstandingBalance",
] as const;
export type MoneyField = (typeof MONEY_FIELDS)[number];

/** Personal data: masked in every response. */
export const PERSONAL_FIELDS: readonly Field[] = ["borrowerName", "phone", "nationalId"];

export const FIELD_LABELS: Record<Field, string> = {
  accountRef: "Account reference",
  borrowerName: "Borrower name",
  phone: "Phone",
  nationalId: "National ID",
  product: "Product",
  openingBalance: "Opening balance",
  chargesAdded: "Charges added",
  paymentsReceived: "Payments received",
  outstandingBalance: "Outstanding balance",
  dueDate: "Due date",
  daysPastDue: "Days past due",
  status: "Status",
};

/** One account as stored. Money is integer fils (1 AED = 100 fils). Dates are YYYY-MM-DD. */
export interface Account {
  accountRef: string;
  borrowerName: string | null;
  phone: string | null;
  nationalId: string | null;
  product: string | null;
  openingBalance: number;
  chargesAdded: number;
  paymentsReceived: number;
  outstandingBalance: number;
  dueDate: string;
  daysPastDue: number | null;
  status: string | null;
}

export function isField(value: unknown): value is Field {
  return typeof value === "string" && (FIELDS as readonly string[]).includes(value);
}

export function isMoneyField(field: Field): field is MoneyField {
  return (MONEY_FIELDS as readonly string[]).includes(field);
}
