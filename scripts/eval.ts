/**
 * Runs the engine over every generated variant and scores it against the answer key.
 * Writes data/eval.json. Rerun with: npm run eval
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { analyze, optionsAfterDecision, toAcceptedFormat, type Analysis, type SettledColumns } from "../src/engine/analyze.ts";
import type { AcceptedFormat } from "../src/engine/drift.ts";
import type { Field } from "../src/engine/fields.ts";
import { readFile } from "../src/engine/read/index.ts";
import type { ReadResult } from "../src/engine/read/types.ts";
import { decideRows } from "../src/engine/rows.ts";
import type { LenderSlug } from "../src/samples/accounts.ts";
import { generateBaseFile, generateVariantFile, VARIANTS, type AnswerKey } from "../src/samples/generator.ts";

const SETS = [
  { name: "main", seed: 20260101, heldOut: false },
  { name: "heldOut", seed: 77001, heldOut: true },
] as const;
const LENDER_SLUGS: LenderSlug[] = ["alder", "birch", "cedar"];

interface ColumnScore {
  columns: number;
  correct: number;
  wrong: number;
  toPerson: number;
}

function emptyColumns(): ColumnScore {
  return { columns: 0, correct: 0, wrong: 0, toPerson: 0 };
}

function scoreColumns(analysis: Analysis, key: AnswerKey, into: ColumnScore, misses: string[], label: string) {
  for (const c of analysis.columns) {
    const truth = key.columns[c.position]?.field ?? null;
    into.columns += 1;
    if (c.decision === "person") into.toPerson += 1;
    else if ((c.field ?? null) === truth) into.correct += 1;
    else {
      into.wrong += 1;
      misses.push(`${label}: column "${c.header}" matched to ${c.field ?? "nothing"}, should be ${truth ?? "nothing"}`);
    }
  }
}

/** What a careful person would answer for each column the engine asked about. */
function personAnswers(analysis: Analysis, key: AnswerKey): SettledColumns {
  const settled: SettledColumns = {};
  for (const c of analysis.columns) {
    if (c.decision === "person") settled[c.position] = (key.columns[c.position]?.field ?? null) as Field | null;
  }
  return settled;
}

async function runSet(set: (typeof SETS)[number]) {
  const columns = emptyColumns();
  const coldStart = emptyColumns();
  const rows = { plantedBad: 0, caught: 0, missed: 0, goodRows: 0, wronglyHeld: 0, duplicatesPlanted: 0, duplicatesCounted: 0, repairsPlanted: 0, repairsLoaded: 0 };
  const changes = {
    riskyPlanted: 0, riskyStopped: 0, riskyStoppedForTheRightReason: 0, riskyMissed: 0,
    safePlanted: 0, safeLetThrough: 0, safeWronglyStopped: 0, safeChangesRecorded: 0, safeChangesExpected: 0,
  };
  const misses: string[] = [];
  const files: unknown[] = [];

  for (const lender of LENDER_SLUGS) {
    const base = generateBaseFile(lender, set.seed);
    const baseRead = await readFile(base.bytes);
    const baseFirst = analyze(baseRead, null);
    scoreColumns(baseFirst, base.key, coldStart, misses, `${set.name}/${base.key.file} (first file)`);
    const baseSettled = analyze(baseRead, null, personAnswers(baseFirst, base.key));
    const accepted: AcceptedFormat = toAcceptedFormat(baseRead, baseSettled, 1, baseSettled.options);

    for (const spec of VARIANTS) {
      const file = generateVariantFile({ lender, variant: spec.name, seed: set.seed, heldOut: set.heldOut });
      const key = file.key;
      const label = `${set.name}/${key.file}`;
      let read: ReadResult;
      try {
        read = await readFile(file.bytes);
      } catch (error) {
        misses.push(`${label}: could not be read (${(error as Error).message})`);
        files.push({ file: key.file, readError: (error as Error).message });
        continue;
      }
      if (read.rows.length !== key.rows) misses.push(`${label}: read ${read.rows.length} rows, file has ${key.rows}`);

      const first = analyze(read, accepted);
      scoreColumns(first, key, columns, misses, label);
      scoreColumns(analyze(read, null), key, coldStart, [], label);
      const final = analyze(read, accepted, personAnswers(first, key));

      const riskyKinds = final.changes.filter((c) => c.risky).map((c) => c.kind);
      const safeKinds = final.changes.filter((c) => !c.risky).map((c) => c.kind);
      const stopped = riskyKinds.length > 0;
      if (key.risky.length > 0) {
        changes.riskyPlanted += 1;
        if (stopped) {
          changes.riskyStopped += 1;
          if (key.risky.every((k) => riskyKinds.includes(k))) changes.riskyStoppedForTheRightReason += 1;
          else misses.push(`${label}: stopped, but for ${riskyKinds.join(", ")} instead of ${key.risky.join(", ")}`);
        } else {
          changes.riskyMissed += 1;
          misses.push(`${label}: risky change (${key.risky.join(", ")}) was not stopped`);
        }
      } else {
        changes.safePlanted += 1;
        if (stopped) {
          changes.safeWronglyStopped += 1;
          misses.push(`${label}: safe change stopped as ${riskyKinds.join(", ")}`);
        } else changes.safeLetThrough += 1;
        for (const k of key.safe) {
          changes.safeChangesExpected += 1;
          if (safeKinds.includes(k)) changes.safeChangesRecorded += 1;
          else misses.push(`${label}: safe change ${k} was not recorded`);
        }
      }

      let rowSummary: Record<string, number> | null = null;
      if (key.decision !== "reject") {
        const options = stopped ? optionsAfterDecision(final, key.decision === "convert" ? "convert" : "accept").options : final.options;
        const decisions = new Map(decideRows(read.rows, final.mapping, options).map((d) => [d.rowNumber, d]));
        const bad = new Set(key.bad.map((b) => b.rowNumber));
        const dups = new Set(key.duplicates.map((d) => d.rowNumber));
        const local = { bad: key.bad.length, caught: 0, missed: 0, good: 0, wronglyHeld: 0 };
        for (const b of key.bad) {
          const d = decisions.get(b.rowNumber);
          if (d?.outcome === "held") local.caught += 1;
          else {
            local.missed += 1;
            misses.push(`${label}: row ${b.rowNumber} (${b.fault}) was not held back`);
          }
        }
        for (const dup of key.duplicates) {
          rows.duplicatesPlanted += 1;
          if (decisions.get(dup.rowNumber)?.outcome === "duplicate") rows.duplicatesCounted += 1;
          else misses.push(`${label}: row ${dup.rowNumber} (exact copy of row ${dup.of}) was not counted as a duplicate`);
        }
        for (const [rowNumber, d] of decisions) {
          if (bad.has(rowNumber) || dups.has(rowNumber)) continue;
          local.good += 1;
          if (d.outcome === "held") {
            local.wronglyHeld += 1;
            if (local.wronglyHeld <= 3) misses.push(`${label}: good row ${rowNumber} held back: ${d.reason}`);
          }
        }
        for (const r of key.repaired) {
          rows.repairsPlanted += 1;
          if (decisions.get(r.rowNumber)?.outcome === "ok") rows.repairsLoaded += 1;
        }
        rows.plantedBad += local.bad;
        rows.caught += local.caught;
        rows.missed += local.missed;
        rows.goodRows += local.good;
        rows.wronglyHeld += local.wronglyHeld;
        rowSummary = local;
      }

      files.push({
        file: key.file,
        variant: key.variant,
        expected: { risky: key.risky, safe: key.safe, decision: key.decision },
        engine: {
          stoppedFor: riskyKinds,
          recorded: safeKinds,
          sentToPerson: first.columns.filter((c) => c.decision === "person").map((c) => c.header),
        },
        rows: rowSummary,
      });
    }
  }
  return { seed: set.seed, variants: files.length, columns, columnsWithNoHistory: coldStart, rows, changes, misses, files };
}

const started = Date.now();
const result: Record<string, unknown> = {
  about:
    "Engine scored against the generator's answer key. 'main' and 'heldOut' use different seeds; heldOut also renames columns with header names from a pool only it uses. Columns sent to a person are answered from the key before rows and changes are scored. Rows are not scored for files whose right decision is to reject them.",
  command: "npm run eval",
};
for (const set of SETS) result[set.name] = await runSet(set);
result.seconds = Math.round((Date.now() - started) / 100) / 10;

mkdirSync("data", { recursive: true });
writeFileSync("data/eval.json", JSON.stringify(result, null, 2) + "\n");

for (const set of SETS) {
  const r = result[set.name] as Awaited<ReturnType<typeof runSet>>;
  console.log(`\n${set.name} (seed ${r.seed}, ${r.variants} files)`);
  console.log(`  columns: ${r.columns.correct} right, ${r.columns.wrong} wrong, ${r.columns.toPerson} sent to a person, of ${r.columns.columns}`);
  console.log(`  columns with no history: ${r.columnsWithNoHistory.correct} right, ${r.columnsWithNoHistory.wrong} wrong, ${r.columnsWithNoHistory.toPerson} to a person, of ${r.columnsWithNoHistory.columns}`);
  console.log(`  bad rows: ${r.rows.caught} caught, ${r.rows.missed} missed of ${r.rows.plantedBad}; good rows wrongly held: ${r.rows.wronglyHeld} of ${r.rows.goodRows}`);
  console.log(`  duplicates counted: ${r.rows.duplicatesCounted} of ${r.rows.duplicatesPlanted}; repairs loaded: ${r.rows.repairsLoaded} of ${r.rows.repairsPlanted}`);
  console.log(`  risky changes stopped: ${r.changes.riskyStopped} of ${r.changes.riskyPlanted} (${r.changes.riskyStoppedForTheRightReason} for the right reason)`);
  console.log(`  safe changes let through: ${r.changes.safeLetThrough} of ${r.changes.safePlanted}; recorded ${r.changes.safeChangesRecorded} of ${r.changes.safeChangesExpected}`);
  console.log(`  misses: ${r.misses.length}`);
}
console.log(`\nWrote data/eval.json in ${result.seconds}s`);
