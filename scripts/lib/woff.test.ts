import { describe, expect, it } from "vitest";
import { inflateSync } from "node:zlib";

import { sfntTables, unwoff, woff } from "./woff";

/** A small sfnt: the tables given, in the order given in the file, the directory sorted by tag as the format asks. */
function sfnt(tables: Record<string, Buffer>, flavor = 0x00010000): Buffer {
  const tags = Object.keys(tables).sort();
  const head = Buffer.alloc(12 + 16 * tags.length);
  head.writeUInt32BE(flavor, 0);
  head.writeUInt16BE(tags.length, 4);
  const parts: Buffer[] = [];
  let offset = head.length;
  // the data goes in reverse tag order, so the directory's order and the file's differ
  const placed = new Map<string, number>();
  for (const tag of [...tags].reverse()) {
    placed.set(tag, offset);
    const padded = Buffer.alloc((tables[tag].length + 3) & ~3);
    tables[tag].copy(padded);
    parts.push(padded);
    offset += padded.length;
  }
  tags.forEach((tag, i) => {
    const at = 12 + 16 * i;
    head.write(tag, at, "latin1");
    head.writeUInt32BE(0x12345678 + i, at + 4);
    head.writeUInt32BE(placed.get(tag)!, at + 8);
    head.writeUInt32BE(tables[tag].length, at + 12);
  });
  return Buffer.concat([head, ...parts]);
}

const tables = {
  cmap: Buffer.from("cmap table ".repeat(40)),
  glyf: Buffer.from("glyph outlines, compressible ".repeat(200)),
  head: Buffer.from([1, 2, 3, 4, 5, 6, 7]), // odd length: padded in both formats
  name: Buffer.from("Lobster Regular, a reserved name"),
};

describe("woff", () => {
  it("keeps every table byte for byte, with its checksum, and adds no metadata or private data", () => {
    const font = sfnt(tables);
    const file = woff(font);
    expect(file.subarray(0, 4).toString("latin1")).toBe("wOFF");
    expect(file.readUInt32BE(4)).toBe(0x00010000);
    expect(file.readUInt32BE(8)).toBe(file.length);
    expect(file.readUInt16BE(12)).toBe(4);
    // metaOffset, metaLength, metaOrigLength, privOffset, privLength
    for (const at of [24, 28, 32, 36, 40]) expect(file.readUInt32BE(at)).toBe(0);
    expect(unwoff(file)).toEqual(sfntTables(font));
    expect(unwoff(file).map((t) => t.tag)).toEqual(["cmap", "glyf", "head", "name"]);
    expect(unwoff(file).map((t) => t.checksum)).toEqual([0x12345678, 0x12345679, 0x1234567a, 0x1234567b]);
  });

  it("gives the size the font has once a browser rebuilds it", () => {
    const font = sfnt(tables);
    // 12 + 16 per table, then each table padded to four bytes
    expect(woff(font).readUInt32BE(16)).toBe(12 + 16 * 4 + 440 + 5800 + 8 + 32);
  });

  it("compresses a table only when that makes it smaller, as the format requires", () => {
    const file = woff(sfnt(tables));
    const entry = (i: number) => ({ offset: file.readUInt32BE(44 + 20 * i + 4), comp: file.readUInt32BE(44 + 20 * i + 8), orig: file.readUInt32BE(44 + 20 * i + 12) });
    const glyf = entry(1), head = entry(2);
    expect(glyf.comp).toBeLessThan(glyf.orig);
    expect(inflateSync(file.subarray(glyf.offset, glyf.offset + glyf.comp)).equals(tables.glyf)).toBe(true);
    expect(head.comp).toBe(head.orig);
    expect(file.subarray(head.offset, head.offset + head.comp).equals(tables.head)).toBe(true);
    // every table starts on a four-byte boundary
    for (let i = 0; i < 4; i++) expect(entry(i).offset % 4).toBe(0);
  });

  it("keeps a CFF font's flavour", () => {
    expect(woff(sfnt(tables, 0x4f54544f)).readUInt32BE(4)).toBe(0x4f54544f);
  });

  it("refuses what isn't a TrueType or OpenType font", () => {
    expect(() => woff(Buffer.from("wOF2 not a font at all"))).toThrow(/not a TrueType or OpenType font/);
    expect(() => woff(Buffer.alloc(8))).toThrow(/not a TrueType or OpenType font/);
  });
});
