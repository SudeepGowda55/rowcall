/**
 * Writes the synthetic sample files and their answer keys to data/samples/.
 *   npm run gen                 the main set (seed 20260101)
 *   npm run gen -- --seed 77001 --held-out
 *   npm run gen -- --demo       the files offered on the desk (seed 7)
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { LenderSlug } from "../src/samples/accounts.ts";
import { buildSample, DEMO_SEED, SAMPLES } from "../src/samples/catalog.ts";
import { generateBaseFile, generateVariantFile, VARIANTS, type GeneratedFile } from "../src/samples/generator.ts";

const args = process.argv.slice(2);
const flag = (name: string) => args.includes(name);
const value = (name: string) => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : undefined;
};

const lenders: LenderSlug[] = ["alder", "birch", "cedar"];
const files: GeneratedFile[] = [];
let dir: string;

if (flag("--demo")) {
  dir = join("data", "samples", "demo");
  for (const lender of lenders) for (const s of SAMPLES) files.push({ ...buildSample(lender, s.id)!, name: `${lender}-${s.id}${extension(buildSample(lender, s.id)!)}` });
} else {
  const seed = Number(value("--seed") ?? 20260101);
  if (!Number.isSafeInteger(seed) || seed < 1) throw new Error("--seed must be a positive whole number");
  const heldOut = flag("--held-out");
  dir = join("data", "samples", `${heldOut ? "held-out" : "main"}-${seed}`);
  for (const lender of lenders) {
    files.push(generateBaseFile(lender, seed));
    for (const v of VARIANTS) files.push(generateVariantFile({ lender, variant: v.name, seed, heldOut }));
  }
}

function extension(f: GeneratedFile): string {
  return f.name.slice(f.name.lastIndexOf("."));
}

mkdirSync(dir, { recursive: true });
for (const f of files) writeFileSync(join(dir, f.name), f.bytes);
writeFileSync(join(dir, "answer-key.json"), JSON.stringify(files.map((f) => ({ ...f.key, file: f.name })), null, 2) + "\n");
console.log(`Wrote ${files.length} files and answer-key.json to ${dir}${flag("--demo") ? ` (seed ${DEMO_SEED})` : ""}`);
