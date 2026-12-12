// WOFF 1.0 (https://www.w3.org/TR/WOFF/): a TrueType or OpenType font's tables, each zlib-compressed when that makes it
// smaller, behind a WOFF header. A browser rebuilds the original tables byte for byte. Nothing is added: no WOFF
// metadata and no private data. So the font itself is unchanged, which is what lets a font whose OFL reserves its name
// keep that name in WOFF form (OFL FAQ 2.2.1). Used by scripts/upload-effects-fonts.ts.
import { deflateSync, inflateSync } from "node:zlib";

/** A font table: its tag, its checksum as the font's directory gives it, and its bytes. */
export type SfntTable = { tag: string; checksum: number; data: Buffer };

const FLAVOURS = new Set([0x00010000, 0x4f54544f, 0x74727565]); // TrueType, OpenType with CFF ('OTTO'), old Apple 'true'
const pad4 = (n: number) => (n + 3) & ~3;

/** A TrueType or OpenType font's tables, in its directory's order (by tag), each exactly as long as it says. */
export function sfntTables(font: Buffer): SfntTable[] {
  if (font.length < 12 || !FLAVOURS.has(font.readUInt32BE(0))) throw new Error("not a TrueType or OpenType font");
  const count = font.readUInt16BE(4);
  if (font.length < 12 + 16 * count) throw new Error("not a TrueType or OpenType font: its table directory is cut short");
  return Array.from({ length: count }, (_, i) => {
    const at = 12 + 16 * i;
    const offset = font.readUInt32BE(at + 8), length = font.readUInt32BE(at + 12);
    if (offset + length > font.length) throw new Error("not a TrueType or OpenType font: a table runs past its end");
    return { tag: font.toString("latin1", at, at + 4), checksum: font.readUInt32BE(at + 4), data: font.subarray(offset, offset + length) };
  });
}

/** The font in WOFF 1.0, its tables unchanged. */
export function woff(font: Buffer): Buffer {
  const tables = sfntTables(font);
  const header = Buffer.alloc(44 + 20 * tables.length);
  const blocks: Buffer[] = [];
  let offset = header.length;
  tables.forEach((table, i) => {
    const deflated = deflateSync(table.data, { level: 9 });
    const stored = deflated.length < table.data.length ? deflated : table.data;
    const at = 44 + 20 * i;
    header.write(table.tag, at, "latin1");
    header.writeUInt32BE(offset, at + 4);
    header.writeUInt32BE(stored.length, at + 8);
    header.writeUInt32BE(table.data.length, at + 12);
    header.writeUInt32BE(table.checksum, at + 16);
    const block = Buffer.alloc(pad4(stored.length));
    stored.copy(block);
    blocks.push(block);
    offset += block.length;
  });
  header.write("wOFF", 0, "latin1");
  header.writeUInt32BE(font.readUInt32BE(0), 4);
  header.writeUInt32BE(offset, 8);
  header.writeUInt16BE(tables.length, 12);
  header.writeUInt32BE(12 + 16 * tables.length + tables.reduce((sum, t) => sum + pad4(t.data.length), 0), 16);
  header.writeUInt16BE(1, 20); // the WOFF file's own version: 1.0
  return Buffer.concat([header, ...blocks]);
}

/** A WOFF 1.0 file's tables, decompressed: how a browser reads it back. */
export function unwoff(file: Buffer): SfntTable[] {
  if (file.toString("latin1", 0, 4) !== "wOFF") throw new Error("not a WOFF file");
  return Array.from({ length: file.readUInt16BE(12) }, (_, i) => {
    const at = 44 + 20 * i;
    const offset = file.readUInt32BE(at + 4), stored = file.readUInt32BE(at + 8), length = file.readUInt32BE(at + 12);
    const block = file.subarray(offset, offset + stored);
    return { tag: file.toString("latin1", at, at + 4), checksum: file.readUInt32BE(at + 16), data: stored < length ? inflateSync(block) : Buffer.from(block) };
  });
}
