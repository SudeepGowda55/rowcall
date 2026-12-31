import { crc32, inflateRawSync } from "node:zlib";
import { FileRejected } from "./types.ts";

/** The most an .xlsx may unpack to, by its own directory and in fact. */
export const MAX_UNPACKED_BYTES = 60 * 1024 * 1024;
const MAX_PARTS = 2_000;
const MB = 1024 * 1024;

const LOCAL = 0x04034b50;
const CENTRAL = 0x02014b50;
const END = 0x06054b50;

interface Part {
  name: string;
  flags: number;
  method: number;
  packedSize: number;
  size: number;
  localOffset: number;
}

const lie = () => new FileRejected("unreadable", "The workbook's contents do not match its own directory, so it was not read.");
const unreadable = () => new FileRejected("unreadable", "The file could not be read as an Excel workbook.");

/** The parts the Excel reader looks at; it skips everything else in the archive. */
function readerUses(name: string): boolean {
  return name.endsWith(".xml") || name.endsWith(".xml.rels");
}

/**
 * Checks an .xlsx before it is parsed, and returns the bytes to hand the Excel reader.
 *
 * First the zip's own central directory is read and the file is refused if its parts add up to more than
 * 60 MB unpacked. The directory is not trusted after that. The reader (read-excel-file on Node, through
 * unzipper-esm) ignores the central directory: it walks the local headers in order and reserves a buffer of
 * whatever size each one states, so a lying header alone could make it reserve gigabytes. So every part the
 * reader uses is inflated here with zlib's maxOutputLength set to the size the directory gave it, which
 * stops a part that inflates further at that size, and a part of any other size is refused. The reader then
 * gets a rebuilt, uncompressed zip whose headers carry the sizes measured here, never the file's own.
 * Peak memory is bounded by about twice the 60 MB limit, plus what the reader needs to parse the XML.
 */
export function checkedWorkbook(bytes: Uint8Array): Uint8Array {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const parts = centralDirectory(bytes, view);

  const declared = parts.reduce((sum, p) => sum + p.size, 0);
  if (declared > MAX_UNPACKED_BYTES) {
    throw new FileRejected("too_large", `The workbook unpacks to ${(declared / MB).toFixed(1)} MB, more than the ${MAX_UNPACKED_BYTES / MB} MB limit.`);
  }

  const seen = new Set<string>();
  const kept: Array<{ name: string; data: Uint8Array }> = [];
  for (const part of parts) {
    if (seen.has(part.name)) throw lie();
    seen.add(part.name);
    const data = partData(bytes, view, part);
    if (part.name.endsWith("/") || !readerUses(part.name)) continue;
    kept.push({ name: part.name, data: inflatePart(data, part) });
  }
  return storedZip(kept);
}

function centralDirectory(bytes: Uint8Array, view: DataView): Part[] {
  // The end record is the last 22 bytes, unless a comment of up to 65,535 bytes follows it.
  let end = -1;
  for (let at = bytes.byteLength - 22; at >= Math.max(0, bytes.byteLength - 22 - 65_535); at--) {
    if (view.getUint32(at, true) === END) {
      end = at;
      break;
    }
  }
  if (end < 0) throw unreadable();
  const disk = view.getUint16(end + 4, true);
  const count = view.getUint16(end + 10, true);
  const size = view.getUint32(end + 12, true);
  const offset = view.getUint32(end + 16, true);
  // 0xFFFF and 0xFFFFFFFF mean the real values are in a zip64 record, used for archives far past any limit here.
  if (disk !== 0 || count === 0xffff || offset === 0xffffffff || size === 0xffffffff) throw unreadable();
  if (count > MAX_PARTS || offset + size > end) throw unreadable();

  const parts: Part[] = [];
  let at = offset;
  for (let i = 0; i < count; i++) {
    if (at + 46 > offset + size || view.getUint32(at, true) !== CENTRAL) throw unreadable();
    const nameLength = view.getUint16(at + 28, true);
    const extraLength = view.getUint16(at + 30, true);
    const commentLength = view.getUint16(at + 32, true);
    const part: Part = {
      flags: view.getUint16(at + 8, true),
      method: view.getUint16(at + 10, true),
      packedSize: view.getUint32(at + 20, true),
      size: view.getUint32(at + 24, true),
      localOffset: view.getUint32(at + 42, true),
      name: new TextDecoder().decode(bytes.subarray(at + 46, at + 46 + nameLength)),
    };
    if (part.packedSize === 0xffffffff || part.size === 0xffffffff || part.localOffset === 0xffffffff) throw unreadable();
    parts.push(part);
    at += 46 + nameLength + extraLength + commentLength;
  }
  return parts;
}

/** The packed bytes of a part, after checking its local header agrees with the directory. */
function partData(bytes: Uint8Array, view: DataView, part: Part): Uint8Array {
  const at = part.localOffset;
  if (at + 30 > bytes.byteLength || view.getUint32(at, true) !== LOCAL) throw lie();
  const flags = view.getUint16(at + 6, true);
  const method = view.getUint16(at + 8, true);
  const packedSize = view.getUint32(at + 18, true);
  const size = view.getUint32(at + 22, true);
  const nameLength = view.getUint16(at + 26, true);
  const extraLength = view.getUint16(at + 28, true);
  const name = new TextDecoder().decode(bytes.subarray(at + 30, at + 30 + nameLength));
  if (name !== part.name || method !== part.method) throw lie();
  // With bit 3 set the sizes follow the data instead, and the local header may hold zeros.
  const sizesLater = (flags & 0x08) !== 0 && packedSize === 0 && size === 0;
  if (!sizesLater && (packedSize !== part.packedSize || size !== part.size)) throw lie();
  const start = at + 30 + nameLength + extraLength;
  if (start + part.packedSize > bytes.byteLength) throw lie();
  return bytes.subarray(start, start + part.packedSize);
}

function inflatePart(data: Uint8Array, part: Part): Uint8Array {
  if (part.flags & 0x01) throw unreadable(); // encrypted
  if (part.method === 0) {
    if (data.byteLength !== part.size) throw lie();
    return data;
  }
  if (part.method !== 8) throw unreadable();
  let out: Buffer;
  try {
    out = inflateRawSync(data, { maxOutputLength: Math.max(1, part.size) });
  } catch (error) {
    if ((error as { code?: string }).code === "ERR_BUFFER_TOO_LARGE") throw lie();
    throw unreadable();
  }
  if (out.byteLength !== part.size) throw lie();
  return out;
}

/** An uncompressed zip of the given parts, with true sizes and checksums. */
function storedZip(parts: Array<{ name: string; data: Uint8Array }>): Uint8Array {
  const chunks: Uint8Array[] = [];
  const central: Uint8Array[] = [];
  let offset = 0;
  for (const part of parts) {
    const name = new TextEncoder().encode(part.name);
    const crc = crc32(part.data);
    const local = new DataView(new ArrayBuffer(30));
    local.setUint32(0, LOCAL, true);
    local.setUint16(4, 10, true);
    local.setUint32(14, crc, true);
    local.setUint32(18, part.data.byteLength, true);
    local.setUint32(22, part.data.byteLength, true);
    local.setUint16(26, name.length, true);
    chunks.push(new Uint8Array(local.buffer), name, part.data);

    const entry = new DataView(new ArrayBuffer(46));
    entry.setUint32(0, CENTRAL, true);
    entry.setUint16(4, 10, true);
    entry.setUint16(6, 10, true);
    entry.setUint32(16, crc, true);
    entry.setUint32(20, part.data.byteLength, true);
    entry.setUint32(24, part.data.byteLength, true);
    entry.setUint16(28, name.length, true);
    entry.setUint32(42, offset, true);
    central.push(new Uint8Array(entry.buffer), name);
    offset += 30 + name.length + part.data.byteLength;
  }
  const centralSize = central.reduce((s, c) => s + c.byteLength, 0);
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, END, true);
  end.setUint16(8, parts.length, true);
  end.setUint16(10, parts.length, true);
  end.setUint32(12, centralSize, true);
  end.setUint32(16, offset, true);
  return Buffer.concat([...chunks, ...central, new Uint8Array(end.buffer)]);
}
