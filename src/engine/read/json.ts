import { z } from "zod";
import { FileRejected, MAX_ROWS, type RawRow } from "./types.ts";

const cell = z.union([z.string(), z.number(), z.boolean(), z.null()]);

/** One page from a lender's paged accounts API. */
export const apiPageSchema = z.object({
  page: z.number().int().min(1),
  totalPages: z.number().int().min(1),
  accounts: z.array(z.record(z.string(), cell)).max(5_000),
  totalOutstanding: z.string().optional(),
});
export type ApiPage = z.infer<typeof apiPageSchema>;

/** What a finished pull is stored as: the pages in order. */
export const pulledFileSchema = z.object({
  source: z.string(),
  pages: z.array(apiPageSchema).min(1),
});

export interface JsonRead {
  rows: RawRow[];
  declaredOutstanding: string | null;
}

/**
 * Turns pulled API pages into rows. The header row is the union of keys in order of first use,
 * and row numbers count accounts from 2 so they line up with a CSV export of the same data.
 */
export function readJson(bytes: Uint8Array): JsonRead {
  let parsed: unknown;
  try {
    parsed = JSON.parse(new TextDecoder("utf-8").decode(bytes));
  } catch {
    throw new FileRejected("unreadable", "The file is not valid JSON.");
  }
  const result = pulledFileSchema.safeParse(parsed);
  if (!result.success) throw new FileRejected("unreadable", "The JSON does not have the expected pages of accounts.");
  const accounts = result.data.pages.flatMap((p) => p.accounts);
  if (accounts.length > MAX_ROWS) {
    throw new FileRejected("too_many_rows", `The pull has ${accounts.length} accounts; the limit is ${MAX_ROWS}.`);
  }
  const keys: string[] = [];
  const seen = new Set<string>();
  for (const a of accounts) for (const k of Object.keys(a)) if (!seen.has(k)) (seen.add(k), keys.push(k));
  const rows: RawRow[] = [{ rowNumber: 1, cells: keys }];
  accounts.forEach((a, i) => {
    rows.push({ rowNumber: i + 2, cells: keys.map((k) => (a[k] === null || a[k] === undefined ? "" : String(a[k]))) });
  });
  const declared = result.data.pages.at(-1)?.totalOutstanding ?? null;
  return { rows, declaredOutstanding: declared };
}
