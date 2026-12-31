import type { Rng } from "./random.ts";

/** All data is synthetic. Phones are +971 50 000 xxxx and national IDs start with 000. */
export type LenderSlug = "alder" | "birch" | "cedar";

export const LENDERS: ReadonlyArray<{ slug: LenderSlug; name: string; usualHourUtc: number }> = [
  { slug: "alder", name: "Lender Alder", usualHourUtc: 4 },
  { slug: "birch", name: "Lender Birch", usualHourUtc: 6 },
  { slug: "cedar", name: "Lender Cedar", usualHourUtc: 5 },
];

export interface SynthAccount {
  accountRef: string;
  borrowerName: string;
  phone: string;
  nationalId: string;
  product: string;
  openingBalance: number;
  chargesAdded: number;
  paymentsReceived: number;
  outstandingBalance: number;
  dueDate: string;
  daysPastDue: number;
  status: string;
}

const FIRST_LATIN = [
  "Omar", "Aisha", "Rahul", "Maria", "Yousef", "Fatima", "Arjun", "Leila", "Khalid", "Priya", "Sami", "Noura",
  "Joseph", "Mariam", "Imran", "Hana", "Tariq", "Grace", "Faisal", "Reem", "Anil", "Salma", "Daniel", "Zainab",
];
const LAST_LATIN = [
  "Haddad", "Rahman", "Nair", "Santos", "Khoury", "Qureshi", "Menon", "Farouk", "Pillai", "Aziz", "Mathew",
  "Saleh", "Kapoor", "Hamdan", "Reyes", "Siddiqui", "Thomas", "Yassin", "Iyer", "Nasser",
];
const FIRST_ARABIC = ["عمر", "عائشة", "يوسف", "فاطمة", "خالد", "ليلى", "سامي", "نورة", "مريم", "طارق", "فيصل", "ريم"];
const LAST_ARABIC = ["الحداد", "الرحمن", "الخوري", "فاروق", "عزيز", "صالح", "حمدان", "ياسين", "ناصر", "القاسم"];

const PRODUCTS_EN = ["Credit card", "Personal loan", "Auto loan", "BNPL"];
const PRODUCTS_AR = ["بطاقة ائتمان", "قرض شخصي", "تمويل سيارة", "اشتر الآن وادفع لاحقا"];

export function statusFor(dpd: number, arabic: boolean): string {
  if (arabic) return dpd === 0 ? "منتظم" : dpd < 90 ? "متأخر 30+" : dpd < 360 ? "متأخر 90+" : "مشطوب";
  return dpd === 0 ? "Current" : dpd < 60 ? "30+" : dpd < 90 ? "60+" : dpd < 360 ? "90+" : "Written off";
}

function refFor(lender: LenderSlug, n: number): string {
  if (lender === "alder") return `ALD-${String(n).padStart(6, "0")}`;
  if (lender === "birch") return `BRC/26/${String(n).padStart(6, "0")}`;
  return `CDR${String(7_000_000 + n)}`;
}

function randomDate(rng: Rng, year: number, month: number): string {
  return `${year}-${String(month).padStart(2, "0")}-${String(rng.int(1, 28)).padStart(2, "0")}`;
}

export function newAccount(rng: Rng, lender: LenderSlug, n: number): SynthAccount {
  const arabic = lender === "cedar" && rng.chance(0.5);
  const borrowerName = arabic
    ? `${rng.pick(FIRST_ARABIC)} ${rng.pick(LAST_ARABIC)}`
    : `${rng.pick(FIRST_LATIN)} ${rng.pick(LAST_LATIN)}`;
  const opening = rng.int(2_000, 120_000) * 100 + rng.int(0, 99);
  const charges = rng.chance(0.2) ? 0 : Math.floor(opening * rng.int(0, 60) / 1000);
  const payments = rng.chance(0.25) ? 0 : Math.floor((opening + charges) * rng.int(5, 90) / 100);
  const dpd = rng.chance(0.3) ? 0 : rng.int(1, 420);
  return {
    accountRef: refFor(lender, n),
    borrowerName,
    phone: `+97150000${String(rng.int(0, 9999)).padStart(4, "0")}`,
    nationalId: `000-${rng.int(1960, 2004)}-${String(rng.int(0, 9_999_999)).padStart(7, "0")}-${rng.int(0, 9)}`,
    product: lender === "cedar" ? rng.pick(PRODUCTS_AR) : rng.pick(PRODUCTS_EN),
    openingBalance: opening,
    chargesAdded: charges,
    paymentsReceived: payments,
    outstandingBalance: opening + charges - payments,
    dueDate: randomDate(rng, 2026, rng.int(1, 12)),
    daysPastDue: dpd,
    status: statusFor(dpd, lender === "cedar"),
  };
}

export function firstMonth(rng: Rng, lender: LenderSlug, count: number): SynthAccount[] {
  return Array.from({ length: count }, (_, i) => newAccount(rng, lender, 100 + i * 3 + rng.int(0, 2)));
}

/** The next month's book: most accounts pay or accrue a little, some close, some are new. */
export function nextMonth(rng: Rng, lender: LenderSlug, accounts: readonly SynthAccount[]): SynthAccount[] {
  const out: SynthAccount[] = [];
  let nextNumber = 100 + accounts.length * 3 + 10;
  for (const a of accounts) {
    if (rng.chance(0.08)) continue;
    const b = { ...a };
    if (rng.chance(0.6)) {
      const pay = Math.min(b.outstandingBalance, Math.floor(b.outstandingBalance * rng.int(2, 30) / 100));
      b.paymentsReceived += pay;
    }
    if (rng.chance(0.3)) b.chargesAdded += rng.int(25, 400) * 100;
    b.outstandingBalance = b.openingBalance + b.chargesAdded - b.paymentsReceived;
    b.daysPastDue = rng.chance(0.4) ? 0 : b.daysPastDue + rng.int(0, 30);
    b.status = statusFor(b.daysPastDue, lender === "cedar");
    const [y, m, d] = b.dueDate.split("-").map(Number) as [number, number, number];
    b.dueDate = m === 12 ? `${y + 1}-01-${String(d).padStart(2, "0")}` : `${y}-${String(m + 1).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
    out.push(b);
  }
  const added = Math.round(accounts.length * rng.int(5, 15) / 100);
  for (let i = 0; i < added; i++) out.push(newAccount(rng, lender, nextNumber++ * 2));
  return out;
}
