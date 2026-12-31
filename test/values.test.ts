import { describe, expect, it } from "vitest";
import { formatFils, parseMoney } from "../src/engine/values/money.ts";
import { parsePhone } from "../src/engine/values/phone.ts";
import { dateOrderEvidence, parseDate, provenDateOrder } from "../src/engine/values/dates.ts";
import { parseDays, parseNationalId } from "../src/engine/values/identity.ts";
import { maskId, maskName, maskPhone, maskSample } from "../src/engine/mask.ts";

describe("parseMoney", () => {
  it("reads plain dirhams as integer fils", () => {
    expect(parseMoney("1234.5")).toEqual({ ok: true, fils: 123450, repairs: [] });
    expect(parseMoney("0.07")).toEqual({ ok: true, fils: 7, repairs: [] });
    expect(parseMoney("12")).toEqual({ ok: true, fils: 1200, repairs: [] });
  });

  it("never goes through floating point", () => {
    // 0.1 + 0.2 style traps: 1.15 * 100 is 114.99999999999999 as a float.
    expect(parseMoney("1.15")).toMatchObject({ fils: 115 });
    expect(parseMoney("4503599627370.49")).toMatchObject({ ok: false });
    expect(parseMoney("999999999.99")).toMatchObject({ fils: 99999999999 });
  });

  it("repairs harmless formatting and records it", () => {
    expect(parseMoney(" AED 12,345.60 ")).toEqual({
      ok: true,
      fils: 1234560,
      repairs: ["extra spaces removed", "currency label removed", "thousands separators removed"],
    });
    expect(parseMoney("(250.00)")).toMatchObject({ ok: true, fils: -25000, repairs: ["brackets read as a negative amount"] });
    expect(parseMoney("١٢٣٫٤٥")).toMatchObject({ ok: true, fils: 12345, repairs: ["Arabic-Indic digits converted"] });
    expect(parseMoney("1,250.00 AED")).toMatchObject({ ok: true, fils: 125000 });
  });

  it("refuses what it cannot read", () => {
    expect(parseMoney("")).toMatchObject({ ok: false });
    expect(parseMoney("N/A")).toMatchObject({ ok: false });
    expect(parseMoney("12,34x.00")).toMatchObject({ ok: false });
    expect(parseMoney("1.234.56")).toMatchObject({ ok: false });
    expect(parseMoney("10.005")).toMatchObject({ ok: false, reason: "the amount has more than two decimal places" });
    expect(parseMoney("(-5)")).toMatchObject({ ok: false });
  });

  it("reads whole fils when the format says so", () => {
    expect(parseMoney("123450", "fils")).toMatchObject({ ok: true, fils: 123450 });
    expect(parseMoney("1234.50", "fils")).toMatchObject({ ok: false });
  });

  it("formats fils", () => {
    expect(formatFils(123456789)).toBe("1,234,567.89");
    expect(formatFils(-5)).toBe("-0.05");
  });
});

describe("parsePhone", () => {
  it("normalises UAE mobiles", () => {
    expect(parsePhone("+971 50 000 1234")).toMatchObject({ ok: true, value: "+971500001234" });
    expect(parsePhone("00971500001234")).toMatchObject({ ok: true, value: "+971500001234" });
    expect(parsePhone("050-000-1234")).toMatchObject({ ok: true, value: "+971500001234", repairs: [] });
    expect(parsePhone("971500001234")).toMatchObject({ ok: true, value: "+971500001234" });
  });

  it("restores a dropped leading zero", () => {
    expect(parsePhone("500001234")).toEqual({ ok: true, value: "+971500001234", repairs: ["leading zero restored"] });
  });

  it("expands an Excel number when no digits were lost", () => {
    expect(parsePhone("9.71500001234E+11")).toMatchObject({ ok: true, value: "+971500001234" });
  });

  it("refuses a phone Excel destroyed", () => {
    const r = parsePhone("9.71501E+11");
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.reason).toContain("cannot be repaired");
  });

  it("allows an empty phone and refuses junk", () => {
    expect(parsePhone("")).toEqual({ ok: true, value: null, repairs: [] });
    expect(parsePhone("call office")).toMatchObject({ ok: false });
    expect(parsePhone("+97150000123")).toMatchObject({ ok: false });
  });
});

describe("parseDate", () => {
  it("reads common layouts", () => {
    expect(parseDate("25/03/2026")).toMatchObject({ ok: true, iso: "2026-03-25" });
    expect(parseDate("03/25/2026", "MDY")).toMatchObject({ ok: true, iso: "2026-03-25" });
    expect(parseDate("2026-03-25")).toMatchObject({ ok: true, iso: "2026-03-25" });
    expect(parseDate("25-Mar-2026")).toMatchObject({ ok: true, iso: "2026-03-25" });
    expect(parseDate("Mar 25, 2026")).toMatchObject({ ok: true, iso: "2026-03-25" });
    expect(parseDate("2026-03-25T00:00:00.000Z")).toMatchObject({ ok: true, iso: "2026-03-25" });
    expect(parseDate("٢٥/٠٣/٢٠٢٦")).toMatchObject({ ok: true, iso: "2026-03-25" });
    expect(parseDate("46106")).toMatchObject({ ok: true, iso: "2026-03-25" });
  });

  it("tells impossible dates from unreadable ones", () => {
    expect(parseDate("31/02/2026")).toMatchObject({ ok: false, impossible: true });
    expect(parseDate("03/25/2026", "DMY")).toMatchObject({ ok: false, impossible: true });
    expect(parseDate("29/02/2025")).toMatchObject({ ok: false, impossible: true });
    expect(parseDate("29/02/2024")).toMatchObject({ ok: true, iso: "2024-02-29" });
    expect(parseDate("next week")).toMatchObject({ ok: false, impossible: false });
  });

  it("proves the order from the values when it can", () => {
    expect(provenDateOrder(dateOrderEvidence(["25/03/2026", "04/05/2026"]))).toBe("DMY");
    expect(provenDateOrder(dateOrderEvidence(["03/25/2026", "04/05/2026"]))).toBe("MDY");
    expect(provenDateOrder(dateOrderEvidence(["03/04/2026", "04/05/2026"]))).toBeNull();
    expect(provenDateOrder(dateOrderEvidence(["2026-03-25"]))).toBeNull();
  });
});

describe("national ID and days", () => {
  it("formats and restores leading zeros", () => {
    expect(parseNationalId("000198512345671")).toMatchObject({ ok: true, value: "000-1985-1234567-1", repairs: [] });
    expect(parseNationalId("198512345671")).toMatchObject({
      ok: true,
      value: "000-1985-1234567-1",
      repairs: ["leading zeros restored"],
    });
    expect(parseNationalId("1.98512E+11")).toMatchObject({ ok: false });
  });

  it("reads whole days", () => {
    expect(parseDays("45")).toMatchObject({ ok: true, value: 45 });
    expect(parseDays("45.0")).toMatchObject({ ok: true, value: 45 });
    expect(parseDays("")).toMatchObject({ ok: true, value: null });
    expect(parseDays("4.5")).toMatchObject({ ok: false });
  });
});

describe("masking", () => {
  it("masks personal values", () => {
    expect(maskName("Omar Haddad")).toBe("O*** H*****");
    expect(maskPhone("+971500001234")).toBe("+971 ** *** **34");
    expect(maskId("000-1985-1234567-1")).toBe("000-****-*******-1");
  });

  it("masks unknown cells that look personal and leaves amounts and dates readable", () => {
    expect(maskSample("Omar Haddad")).toBe("O*** H*****");
    expect(maskSample("0500001234")).not.toContain("0001");
    expect(maskSample("000-1985-1234567-1")).toBe("000-****-*******-1");
    expect(maskSample("12,345.67")).toBe("12,345.67");
    expect(maskSample("123456.78")).toBe("123456.78");
    expect(maskSample("25/03/2026")).toBe("25/03/2026");
    expect(maskSample("Credit card")).toBe("Credit card");
    expect(maskSample("9.71501E+11")).not.toContain("71501");
  });
});
