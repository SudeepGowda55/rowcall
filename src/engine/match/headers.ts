import type { Field } from "../fields.ts";

/**
 * Lower-cases, strips punctuation and Arabic diacritics, and unifies Arabic letter forms,
 * so "Account No." and "account_no" and "رقم الحساب" compare cleanly.
 */
export function normalizeHeader(header: string): string {
  return header
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[\u064B-\u065F\u0670\u0640]/g, "") // harakat and tatweel
    .replace(/[أإآٱ]/g, "ا")
    .replace(/ة/g, "ه")
    .replace(/ى/g, "ي")
    .replace(/&/g, " and ")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/** A deliberately small list. Values and the lender's history do the rest. */
const SYNONYMS: Record<Field, string[]> = {
  accountRef: [
    "account ref", "account reference", "account number", "account no", "account", "acct no", "acct ref",
    "loan id", "loan number", "loan no", "contract no", "contract number", "agreement no", "reference",
    "رقم الحساب", "رقم العقد", "رقم القرض", "المرجع",
  ],
  borrowerName: [
    "borrower", "borrower name", "customer name", "customer", "client name", "name", "full name",
    "اسم العميل", "الاسم", "اسم المقترض", "العميل",
  ],
  phone: [
    "phone", "phone number", "mobile", "mobile number", "mobile no", "contact number", "tel", "telephone",
    "رقم الهاتف", "الهاتف", "رقم الجوال", "الجوال", "رقم الموبايل",
  ],
  nationalId: [
    "national id", "emirates id", "eid", "id number", "id no", "national id number",
    "رقم الهويه", "الهويه", "الهويه الوطنيه", "رقم الهويه الوطنيه",
  ],
  product: ["product", "product type", "loan type", "facility type", "المنتج", "نوع المنتج", "نوع القرض"],
  openingBalance: [
    "opening balance", "original amount", "original balance", "principal", "loan amount", "opening",
    "الرصيد الافتتاحي", "المبلغ الاصلي", "مبلغ القرض",
  ],
  chargesAdded: [
    "charges", "charges added", "fees", "late fees", "fees and charges", "interest and fees",
    "الرسوم", "الرسوم المضافه", "الرسوم والغرامات",
  ],
  paymentsReceived: [
    "payments", "payments received", "paid", "amount paid", "total paid", "paid to date", "repayments",
    "المدفوعات", "المبالغ المدفوعه", "المسدد",
  ],
  outstandingBalance: [
    "outstanding", "outstanding balance", "balance", "balance due", "amount due", "total due",
    "current balance", "total outstanding",
    "الرصيد المستحق", "المبلغ المستحق", "الرصيد القائم", "المستحق",
  ],
  dueDate: [
    "due date", "next due date", "payment due date", "due", "تاريخ الاستحقاق", "تاريخ السداد",
  ],
  daysPastDue: [
    "dpd", "days past due", "days overdue", "overdue days", "أيام التأخير", "ايام التاخير", "عدد ايام التاخير",
  ],
  status: ["status", "account status", "bucket", "الحاله", "حاله الحساب"],
};

const NORMALIZED: Array<{ field: Field; synonym: string; tokens: Set<string> }> = Object.entries(SYNONYMS).flatMap(
  ([field, list]) =>
    list.map((s) => {
      const synonym = normalizeHeader(s);
      return { field: field as Field, synonym, tokens: new Set(synonym.split(" ")) };
    }),
);

/** Words that say nothing about the field on their own. */
const WEAK_TOKENS = new Set(["no", "number", "id", "amount", "total", "date", "type", "the", "of", "and", "رقم"]);

/** How strongly the header alone suggests each field, 0 to 1. */
export function headerScores(header: string): Map<Field, number> {
  const scores = new Map<Field, number>();
  const h = normalizeHeader(header);
  if (h === "") return scores;
  const tokens = new Set(h.split(" "));
  for (const { field, synonym, tokens: synTokens } of NORMALIZED) {
    let score = 0;
    if (h === synonym) score = 1;
    else {
      const shared = [...tokens].filter((t) => synTokens.has(t) && !WEAK_TOKENS.has(t)).length;
      if (shared > 0) {
        const union = new Set([...tokens, ...synTokens]).size;
        score = 0.35 + 0.45 * (shared / union);
      }
    }
    if (score > (scores.get(field) ?? 0)) scores.set(field, score);
  }
  return scores;
}

/** True when the header is any known name, used to find the header row. */
export function isKnownHeader(header: string): boolean {
  const best = Math.max(0, ...headerScores(header).values());
  return best >= 0.6;
}
