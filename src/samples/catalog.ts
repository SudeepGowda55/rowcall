import type { LenderSlug } from "./accounts.ts";
import { generateBaseFile, generateVariantFile, type GeneratedFile } from "./generator.ts";

/** Prepared synthetic files for the desk. Built on request from a fixed seed, so nothing is stored on disk. */
export const DEMO_SEED = 7;

export interface SampleInfo {
  id: string;
  title: string;
  description: string;
  variant: string;
  count?: number;
}

export const SAMPLES: readonly SampleInfo[] = [
  { id: "first-file", title: "First file", description: "The lender's usual file, with a few bad rows in it. Load this first.", variant: "base" },
  { id: "big-file", title: "Big first file", description: "Four thousand accounts, slow enough to pull the plug halfway.", variant: "base", count: 4000 },
  { id: "next-month", title: "Next month", description: "Same format, a month later.", variant: "clean" },
  { id: "renamed-columns", title: "Renamed columns", description: "Two or three headers renamed.", variant: "renamed" },
  { id: "meaningless-header", title: "Meaningless header", description: "One header replaced by a name that says nothing.", variant: "renamed-opaque" },
  { id: "reshuffled", title: "Reshuffled", description: "Columns reordered and renamed, and a new one added.", variant: "combo" },
  { id: "amounts-in-fils", title: "Amounts in fils", description: "Amounts sent as whole fils instead of dirhams.", variant: "unit-fils" },
  { id: "dates-swapped", title: "Dates swapped", description: "Dates written month first.", variant: "date-swap" },
  { id: "payments-negative", title: "Payments negative", description: "Payments written as negative numbers.", variant: "payment-sign" },
  { id: "half-missing", title: "Half the rows missing", description: "Only about a third of the usual rows.", variant: "row-drop" },
  { id: "column-missing", title: "Column missing", description: "A required column is not in the file.", variant: "required-dropped" },
];

export function buildSample(lender: LenderSlug, id: string): GeneratedFile | null {
  const info = SAMPLES.find((s) => s.id === id);
  if (!info) return null;
  if (info.variant === "base") return generateBaseFile(lender, DEMO_SEED, info.count);
  return generateVariantFile({ lender, variant: info.variant, seed: DEMO_SEED });
}
