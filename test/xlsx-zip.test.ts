import { deflateRawSync, inflateRawSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { readFile } from "../src/engine/read/index.ts";
import { FileRejected } from "../src/engine/read/types.ts";
import { writeXlsx } from "../src/samples/xlsx-writer.ts";

const MB = 1024 * 1024;

interface Part {
  name: string;
  data: Uint8Array;
  /** Uncompressed size to write in the central directory instead of the true one. */
  claim?: number;
  /** Uncompressed size to write in the part's local header instead of the true one. */
  localClaim?: number;
}

/** The parts of a zip whose local headers carry their sizes (as writeXlsx writes them). */
function partsOf(zip: Uint8Array): Part[] {
  const view = new DataView(zip.buffer, zip.byteOffset, zip.byteLength);
  const parts: Part[] = [];
  let at = 0;
  while (view.getUint32(at, true) === 0x04034b50) {
    const size = view.getUint32(at + 18, true);
    const nameLength = view.getUint16(at + 26, true);
    const extraLength = view.getUint16(at + 28, true);
    const name = new TextDecoder().decode(zip.subarray(at + 30, at + 30 + nameLength));
    const start = at + 30 + nameLength + extraLength;
    parts.push({ name, data: inflateRawSync(zip.subarray(start, start + size)) });
    at = start + size;
  }
  return parts;
}

/** Writes a deflated zip, with sizes that may lie. CRCs are left at 0, as a careless writer might. */
function zip(parts: Part[]): Uint8Array {
  const chunks: Uint8Array[] = [];
  const central: Uint8Array[] = [];
  let offset = 0;
  for (const part of parts) {
    const name = new TextEncoder().encode(part.name);
    const packed = deflateRawSync(part.data, { level: 9 });
    const local = new DataView(new ArrayBuffer(30));
    local.setUint32(0, 0x04034b50, true);
    local.setUint16(4, 20, true);
    local.setUint16(8, 8, true);
    local.setUint32(18, packed.length, true);
    local.setUint32(22, part.localClaim ?? part.claim ?? part.data.length, true);
    local.setUint16(26, name.length, true);
    chunks.push(new Uint8Array(local.buffer), name, packed);
    const entry = new DataView(new ArrayBuffer(46));
    entry.setUint32(0, 0x02014b50, true);
    entry.setUint16(4, 20, true);
    entry.setUint16(6, 20, true);
    entry.setUint16(10, 8, true);
    entry.setUint32(20, packed.length, true);
    entry.setUint32(24, part.claim ?? part.data.length, true);
    entry.setUint16(28, name.length, true);
    entry.setUint32(42, offset, true);
    central.push(new Uint8Array(entry.buffer), name);
    offset += 30 + name.length + packed.length;
  }
  const size = central.reduce((s, c) => s + c.length, 0);
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true);
  end.setUint16(8, parts.length, true);
  end.setUint16(10, parts.length, true);
  end.setUint32(12, size, true);
  end.setUint32(16, offset, true);
  return new Uint8Array(Buffer.concat([...chunks, ...central, new Uint8Array(end.buffer)]));
}

function workbookParts(): Part[] {
  return partsOf(
    writeXlsx([
      [{ kind: "text", text: "Account No" }, { kind: "text", text: "Customer Name" }, { kind: "text", text: "Outstanding" }],
      [{ kind: "text", text: "A-1" }, { kind: "text", text: "Omar Haddad" }, { kind: "number", text: "10.50" }],
      [{ kind: "text", text: "A-2" }, { kind: "text", text: "Aisha Nair" }, { kind: "number", text: "20.00" }],
    ]),
  );
}

async function rejection(bytes: Uint8Array): Promise<FileRejected> {
  try {
    await readFile(bytes);
  } catch (error) {
    if (error instanceof FileRejected) return error;
    throw error;
  }
  throw new Error("the file was read");
}

describe("an .xlsx is a zip", () => {
  it("still reads a workbook rewritten by another zip writer", async () => {
    const r = await readFile(zip(workbookParts()));
    expect(r.headers).toEqual(["Account No", "Customer Name", "Outstanding"]);
    expect(r.rows.map((x) => x.cells)).toEqual([["A-1", "Omar Haddad", "10.50"], ["A-2", "Aisha Nair", "20.00"]]);
  });

  it("refuses a small file whose own directory says it unpacks past 60 MB", async () => {
    const padding = { name: "xl/worksheets/sheet2.xml", data: new Uint8Array(61 * MB).fill(0x20) };
    const bytes = zip([...workbookParts(), padding]);
    expect(bytes.byteLength).toBeLessThan(200_000);
    const error = await rejection(bytes);
    expect(error.code).toBe("too_large");
    expect(error.message).toMatch(/^The workbook unpacks to 61\.\d MB, more than the 60 MB limit\.$/);
  });

  it("does not trust a directory that claims less than a part really holds", async () => {
    // Both the directory and the local header say 1,000 bytes; the part inflates to 61 MB.
    const padding = { name: "xl/worksheets/sheet2.xml", data: new Uint8Array(61 * MB).fill(0x20), claim: 1_000 };
    const error = await rejection(zip([...workbookParts(), padding]));
    expect(error.code).toBe("unreadable");
    expect(error.message).toBe("The workbook's contents do not match its own directory, so it was not read.");
  });

  it("never hands the reader a local header that claims more than the directory", async () => {
    // The reader sizes its buffer from each local header, so this lie alone would make it reserve 64 MB.
    const parts = workbookParts().map((p) => (p.name === "xl/worksheets/sheet1.xml" ? { ...p, localClaim: 64 * MB } : p));
    const error = await rejection(zip(parts));
    expect(error.code).toBe("unreadable");
    expect(error.message).toBe("The workbook's contents do not match its own directory, so it was not read.");
  });
});
