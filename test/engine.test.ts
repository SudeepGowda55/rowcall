import { describe, expect, it } from "vitest";
import { analyze, optionsAfterDecision, toAcceptedFormat } from "../src/engine/analyze.ts";
import { readFile } from "../src/engine/read/index.ts";
import { checkRow, compareAccount, decideRows, DEFAULT_OPTIONS, findDuplicates } from "../src/engine/rows.ts";
import { matchColumns } from "../src/engine/match/match.ts";
import { generateBaseFile, generateVariantFile } from "../src/samples/generator.ts";
import type { LenderSlug } from "../src/samples/accounts.ts";

const SEED = 4242;

async function accepted(lender: LenderSlug) {
  const base = generateBaseFile(lender, SEED);
  const read = await readFile(base.bytes);
  const analysis = analyze(read, null);
  return toAcceptedFormat(read, analysis, 1, analysis.options);
}

async function variant(lender: LenderSlug, name: string) {
  const file = generateVariantFile({ lender, variant: name, seed: SEED });
  return { file, read: await readFile(file.bytes) };
}

describe("matching columns", () => {
  it("matches a lender's first file from headers and values", async () => {
    const base = generateBaseFile("alder", SEED);
    const read = await readFile(base.bytes);
    const a = analyze(read, null);
    expect(a.status).toBe("ready");
    expect(a.columns.map((c) => c.field)).toEqual(base.key.columns.map((c) => c.field));
  });

  it("matches Arabic headers", async () => {
    const base = generateBaseFile("cedar", SEED);
    const a = analyze(await readFile(base.bytes), null);
    expect(a.columns.map((c) => c.field)).toEqual(base.key.columns.map((c) => c.field));
  });

  it("sends an unclear column to a person with candidates and masked samples", () => {
    const names = ["Omar Haddad", "Aisha Nair", "Rahul Menon", "Maria Santos"];
    const result = matchColumns(
      ["Ref", "Person A", "Person B"],
      [["A-0001", "A-0002", "A-0003", "A-0004"], names, names.slice().reverse()],
      null,
    );
    const unclear = result.columns.filter((c) => c.decision === "person");
    expect(unclear.length).toBeGreaterThan(0);
    for (const c of unclear) {
      expect(c.candidates.length).toBeGreaterThan(0);
      expect(c.samples).toHaveLength(3);
      for (const s of c.samples) expect(names).not.toContain(s);
    }
  });

  it("matches a renamed column by its values against last time", async () => {
    const prev = await accepted("alder");
    const { file, read } = await variant("alder", "renamed-opaque");
    const a = analyze(read, prev);
    const opaque = a.columns.find((c) => !file.key.columns.some((k) => k.header === c.header && prev.columns.some((p) => p.header === k.header)));
    expect(opaque).toBeDefined();
    expect(opaque!.field).toBe(file.key.columns[opaque!.position]!.field);
    expect(a.changes.map((c) => c.kind)).toContain("header_renamed");
  });
});

describe("noticing change", () => {
  it("lets safe changes through and records them", async () => {
    const prev = await accepted("alder");
    const { read } = await variant("alder", "combo");
    const a = analyze(read, prev);
    expect(a.status).toBe("ready");
    const kinds = a.changes.map((c) => c.kind);
    expect(kinds).toEqual(expect.arrayContaining(["columns_reordered", "header_renamed", "column_added"]));
    expect(a.changes.every((c) => !c.risky)).toBe(true);
  });

  it.each([
    ["unit-fils", "amount_scale"],
    ["date-swap", "date_order"],
    ["payment-sign", "payment_sign"],
    ["row-drop", "row_count_drop"],
    ["outstanding-inflated", "outstanding_jump"],
    ["required-dropped", "required_missing"],
  ])("stops %s as %s with a sentence and examples", async (name, kind) => {
    const prev = await accepted("alder");
    const { read } = await variant("alder", name);
    const a = analyze(read, prev);
    expect(a.status).toBe("stopped");
    const change = a.changes.find((c) => c.kind === kind && c.risky);
    expect(change).toBeDefined();
    expect(change!.sentence).toMatch(/\.$/);
    expect(change!.actions).toContain("reject");
  });

  it("converts amounts sent in fils", async () => {
    const prev = await accepted("cedar");
    const { read, file } = await variant("cedar", "unit-fils");
    const a = analyze(read, prev);
    const { options, newFormat } = optionsAfterDecision(a, "convert");
    expect(options.amountUnit).toBe("fils");
    expect(newFormat).toBe(false);
    const decisions = decideRows(read.rows, a.mapping, options);
    const bad = new Set(file.key.bad.map((b) => b.rowNumber));
    const dups = new Set(file.key.duplicates.map((b) => b.rowNumber));
    const wronglyHeld = decisions.filter((d) => d.outcome === "held" && !bad.has(d.rowNumber) && !dups.has(d.rowNumber));
    expect(wronglyHeld).toEqual([]);
  });
});

describe("checking rows", () => {
  const cells = {
    accountRef: "A-1",
    borrowerName: "Omar Haddad",
    phone: "0500001234",
    nationalId: "000-1985-1234567-1",
    openingBalance: "1,000.00",
    chargesAdded: "(50.00)",
    paymentsReceived: "200.00",
    outstandingBalance: "AED 750.00",
    dueDate: "25/03/2026",
    daysPastDue: "١٢",
    status: "Current",
  };

  it("repairs harmless things and records each repair", () => {
    const r = checkRow(cells, DEFAULT_OPTIONS);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.account).toMatchObject({ openingBalance: 100000, chargesAdded: -5000, outstandingBalance: 75000, daysPastDue: 12, phone: "+971500001234" });
    expect(r.repairs.map((x) => x.note)).toEqual(
      expect.arrayContaining(["thousands separators removed", "brackets read as a negative amount", "currency label removed", "Arabic-Indic digits converted"]),
    );
  });

  it.each([
    [{ accountRef: "" }, "the account reference is missing"],
    [{ outstandingBalance: "N/A" }, "the amount is not a number"],
    [{ dueDate: "31/02/2026" }, "day 31 does not exist in that month"],
    [{ dueDate: "TBC" }, "the date is not readable"],
    [{ phone: "9.71501E+11" }, "cannot be repaired"],
    [{ outstandingBalance: "760.00" }, "opening + charges - payments is 750.00"],
    [{ paymentsReceived: "1,000.00", outstandingBalance: "-50.00" }, "the outstanding balance is negative"],
  ])("holds back %o", (change, reason) => {
    const r = checkRow({ ...cells, ...change }, DEFAULT_OPTIONS);
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.problems.map((p) => p.reason).join(" | ")).toContain(reason);
    expect(Object.values(change)).toContain(r.problems[0]!.rawCell);
  });

  it("tells exact duplicates from conflicting ones", () => {
    const rows = [
      { rowNumber: 2, cells: ["A-1", "10.00"] },
      { rowNumber: 3, cells: ["A-1", "10.00"] },
      { rowNumber: 4, cells: ["A-2", "10.00"] },
      { rowNumber: 5, cells: ["A-2", "11.00"] },
    ];
    const marks = findDuplicates(rows, { accountRef: 0, outstandingBalance: 1 });
    expect(marks.get(2)).toBeUndefined();
    expect(marks.get(3)).toMatchObject({ kind: "exact", firstRow: 2 });
    expect(marks.get(4)).toMatchObject({ kind: "conflict" });
    expect(marks.get(5)).toMatchObject({ kind: "conflict", rows: [4, 5] });
  });

  it("compares an incoming account with the stored one", () => {
    const r = checkRow(cells, DEFAULT_OPTIONS);
    if (!r.ok) throw new Error("expected ok");
    expect(compareAccount(null, r.account).outcome).toBe("added");
    expect(compareAccount(r.account, { ...r.account }).outcome).toBe("unchanged");
    const changed = compareAccount(r.account, { ...r.account, outstandingBalance: 1, paymentsReceived: 2 });
    expect(changed).toEqual({
      outcome: "updated",
      before: { paymentsReceived: 20000, outstandingBalance: 75000 },
      after: { paymentsReceived: 2, outstandingBalance: 1 },
    });
  });
});
