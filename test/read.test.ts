import { describe, expect, it } from "vitest";
import { readFile } from "../src/engine/read/index.ts";
import { decodeText, detectDelimiter } from "../src/engine/read/csv.ts";
import { FileRejected, MAX_FILE_BYTES } from "../src/engine/read/types.ts";
import { encodeWindows1256, writeXlsx } from "../src/samples/xlsx-writer.ts";

const enc = (s: string) => new TextEncoder().encode(s);

describe("CSV", () => {
  it("detects the delimiter and keeps line numbers", async () => {
    const r = await readFile(enc("Account No;Customer Name;Outstanding\nA-1;Omar Haddad;10.00\n\nA-2;Aisha Nair;\"1,250.00\"\n"));
    expect(r.delimiter).toBe(";");
    expect(r.headers).toEqual(["Account No", "Customer Name", "Outstanding"]);
    expect(r.rows.map((x) => x.rowNumber)).toEqual([2, 4]);
    expect(r.rows[1]!.cells[2]).toBe("1,250.00");
  });

  it("ignores delimiters inside quotes when detecting", () => {
    expect(detectDelimiter('a|b|c\n"1,2"|"3,4"|5\n6|7|8')).toBe("|");
    expect(detectDelimiter("a\tb\tc\n1\t2\t3")).toBe("\t");
  });

  it("strips a BOM and falls back to Windows-1256", () => {
    const bom = new Uint8Array([0xef, 0xbb, 0xbf, ...enc("a,b")]);
    expect(decodeText(bom)).toEqual({ text: "a,b", encoding: "utf-8", hadBom: true });
    const arabic = encodeWindows1256("رقم الحساب,اسم العميل");
    expect(decodeText(arabic)).toMatchObject({ text: "رقم الحساب,اسم العميل", encoding: "windows-1256" });
  });

  it("finds the header below title rows by content and sets a totals row aside", async () => {
    const text = [
      "Lender Alder monthly file",
      "Synthetic data",
      "",
      "Account No,Customer Name,Outstanding,Due Date",
      "A-1,Omar Haddad,10.00,01/02/2026",
      "A-2,Aisha Nair,20.00,03/02/2026",
      "Total,,30.00,",
    ].join("\n");
    const r = await readFile(enc(text));
    expect(r.titleRows).toBe(2); // blank lines are not counted
    expect(r.headerRowNumber).toBe(4);
    expect(r.rows).toHaveLength(2);
    expect(r.trailer?.cells[2]).toBe("30.00");
  });
});

describe("Excel", () => {
  it("reads title rows, date cells, exact numbers and a totals row", async () => {
    const bytes = writeXlsx([
      [{ kind: "text", text: "Lender Birch placement" }],
      [],
      [
        { kind: "text", text: "Loan ID" },
        { kind: "text", text: "Borrower" },
        { kind: "text", text: "Balance Due" },
        { kind: "text", text: "Next Due Date" },
        { kind: "text", text: "Phone Number" },
      ],
      [
        { kind: "text", text: "BRC/26/000101" },
        { kind: "text", text: "Omar Haddad" },
        { kind: "number", text: "1234.15" },
        { kind: "date", serial: 46106 },
        { kind: "number", text: "971500001234" },
      ],
      [{ kind: "text", text: "Total" }, null, { kind: "number", text: "1234.15" }, null, null],
    ]);
    const r = await readFile(bytes);
    expect(r.kind).toBe("xlsx");
    expect(r.headerRowNumber).toBe(3);
    expect(r.rows).toEqual([{ rowNumber: 4, cells: ["BRC/26/000101", "Omar Haddad", "1234.15", "2026-03-25", "971500001234"] }]);
    expect(r.trailer?.cells[2]).toBe("1234.15");
  });
});

describe("JSON pages", () => {
  it("joins pages into rows and keeps the declared total", async () => {
    const pages = [
      { page: 1, totalPages: 2, accounts: [{ account_number: "A-1", outstanding: "10.00" }] },
      { page: 2, totalPages: 2, accounts: [{ account_number: "A-2", outstanding: "5.00", status: "Current" }], totalOutstanding: "15.00" },
    ];
    const r = await readFile(enc(JSON.stringify({ source: "test", pages })));
    expect(r.kind).toBe("json");
    expect(r.headers).toEqual(["account_number", "outstanding", "status"]);
    expect(r.rows.map((x) => x.cells)).toEqual([["A-1", "10.00", ""], ["A-2", "5.00", "Current"]]);
    expect(r.declaredOutstanding).toBe("15.00");
  });
});

describe("limits", () => {
  it("refuses files over 4 MB before parsing", async () => {
    const big = new Uint8Array(MAX_FILE_BYTES + 1);
    await expect(readFile(big)).rejects.toMatchObject({ code: "too_large" });
  });

  it("refuses more than 50,000 rows before parsing", async () => {
    const text = "a,b,c\n" + "1,2,3\n".repeat(50_200);
    await expect(readFile(enc(text))).rejects.toBeInstanceOf(FileRejected);
    await expect(readFile(enc(text))).rejects.toMatchObject({ code: "too_many_rows" });
  });

  it("refuses a file without a recognisable header", async () => {
    await expect(readFile(enc("1,2,3\n4,5,6\n"))).rejects.toMatchObject({ code: "no_header" });
  });
});
