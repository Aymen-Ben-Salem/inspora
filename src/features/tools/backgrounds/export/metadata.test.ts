import sharp from "sharp";
import { describe, expect, it } from "vitest";
import type { Credit } from "../credits";
import { crc32, creditComment, fileCredits, gifComment, pngChunks, webpChunks, withJpegComment, withPngCredits, withWebpCredits, xmpPacket } from "./metadata";

const raul: Credit = { kind: "After", post: "shader-dial", title: "Shader Dial", creator: { name: "Raul", username: "raul_dronca" }, href: "/posts/shader-dial" };
const shapeOnly: Credit = { kind: "Shape after", post: "gone-post", title: "Moving mountains", creator: { name: "Nic", username: "nicforey" }, href: null };

/** A small picture with a gradient, in each format, from sharp. */
async function picture(format: "png" | "jpeg" | "webp", options: object = {}) {
  const width = 48;
  const height = 32;
  const raw = Buffer.alloc(width * height * 3);
  for (let i = 0; i < width * height; i++) raw.set([(i % width) * 5, Math.floor(i / width) * 7, 128], i * 3);
  const image = sharp(raw, { raw: { width, height, channels: 3 } });
  const out = format === "png" ? image.png(options) : format === "jpeg" ? image.jpeg(options) : image.webp(options);
  return new Uint8Array(await out.toBuffer());
}

const textChunks = (png: Uint8Array) =>
  pngChunks(png)!
    .filter((c) => c.type === "tEXt" || c.type === "iTXt")
    .map((c) => {
      const data = png.subarray(c.at + 8, c.at + 8 + c.length);
      const zero = data.indexOf(0);
      const keyword = new TextDecoder("latin1").decode(data.subarray(0, zero));
      if (c.type === "tEXt") return [keyword, new TextDecoder("latin1").decode(data.subarray(zero + 1))];
      // iTXt: keyword 0 flag method language 0 translated 0 text
      let at = zero + 3;
      at = data.indexOf(0, at) + 1;
      at = data.indexOf(0, at) + 1;
      return [keyword, new TextDecoder().decode(data.subarray(at))];
    });

describe("file credits", () => {
  it("name the tool with the design's link, the credits and the lead work's page", () => {
    const file = fileCredits([raul], { look: "silk" }, "AbC");
    expect(file.software).toBe("Inspora Moving Backgrounds, https://www.inspora.design/tools/backgrounds#AbC");
    expect(file.author).toBe("After Shader Dial by @raul_dronca");
    expect(file.source).toBe("https://www.inspora.design/posts/shader-dial");
    expect(creditComment(file)).toBe(`${file.software} · ${file.author} · ${file.source}`);
  });

  it("carry only the tool for a design of Inspora's own, and no page for a work that isn't public", () => {
    expect(fileCredits([], { look: "folio" }, "x")).toEqual({ software: expect.any(String), author: null, source: null });
    const shape = fileCredits([shapeOnly], { look: "contours" }, "x");
    expect(shape.author).toBe("Shape after Moving mountains by @nicforey");
    expect(shape.source).toBeNull();
  });
});

describe("PNG", () => {
  it("gets an sRGB tag and the credits as text chunks right after its header, and still decodes", async () => {
    const png = await picture("png");
    const out = withPngCredits(png, fileCredits([raul], { look: "silk" }, "AbC"));
    const chunks = pngChunks(out)!;
    expect(chunks.map((c) => c.type).slice(0, 5)).toEqual(["IHDR", "sRGB", "tEXt", "tEXt", "tEXt"]);
    expect(textChunks(out)).toEqual([
      ["Software", "Inspora Moving Backgrounds, https://www.inspora.design/tools/backgrounds#AbC"],
      ["Author", "After Shader Dial by @raul_dronca"],
      ["Source", "https://www.inspora.design/posts/shader-dial"],
    ]);
    // every chunk's CRC is right
    const view = new DataView(out.buffer, out.byteOffset);
    for (const c of chunks) expect(view.getUint32(c.at + 8 + c.length)).toBe(crc32(out, c.at + 4, c.at + 8 + c.length));
    const decoded = await sharp(Buffer.from(out)).raw().toBuffer({ resolveWithObject: true });
    const original = await sharp(Buffer.from(png)).raw().toBuffer();
    expect(decoded.info.width).toBe(48);
    expect(Buffer.compare(decoded.data, original)).toBe(0);
    expect((await sharp(Buffer.from(out)).metadata()).comments).toEqual(expect.arrayContaining([{ keyword: "Author", text: "After Shader Dial by @raul_dronca" }]));
  });

  it("puts text beyond Latin-1 in iTXt, as UTF-8", async () => {
    const out = withPngCredits(await picture("png"), { software: "Inspora", author: "After 星 by @hoshi", source: null });
    expect(pngChunks(out)!.map((c) => c.type)).toContain("iTXt");
    expect(textChunks(out)).toContainEqual(["Author", "After 星 by @hoshi"]);
    expect((await sharp(Buffer.from(out)).raw().toBuffer({ resolveWithObject: true })).info.height).toBe(32);
  });

  it("keeps a colour space it already states, and leaves bytes that aren't a PNG alone", async () => {
    const png = withPngCredits(await picture("png"), { software: "a", author: null, source: null });
    const twice = withPngCredits(png, { software: "b", author: null, source: null });
    expect(pngChunks(twice)!.filter((c) => c.type === "sRGB")).toHaveLength(1);
    const notPng = new Uint8Array([1, 2, 3, 4]);
    expect(withPngCredits(notPng, { software: "a", author: null, source: null })).toBe(notPng);
  });
});

describe("JPG", () => {
  it("gets the credits as a comment after its APP segments, and still decodes", async () => {
    const jpeg = await picture("jpeg", { quality: 97 });
    const out = withJpegComment(jpeg, "Inspora Moving Backgrounds · After 星 by @hoshi");
    // SOI, then APPn segments, then our COM
    let at = 2;
    while (out[at] === 0xff && out[at + 1] >= 0xe0 && out[at + 1] <= 0xef) at += 2 + ((out[at + 2] << 8) | out[at + 3]);
    expect([out[at], out[at + 1]]).toEqual([0xff, 0xfe]);
    const length = (out[at + 2] << 8) | out[at + 3];
    expect(new TextDecoder().decode(out.subarray(at + 4, at + 2 + length))).toBe("Inspora Moving Backgrounds · After 星 by @hoshi");
    const decoded = await sharp(Buffer.from(out)).raw().toBuffer();
    expect(Buffer.compare(decoded, await sharp(Buffer.from(jpeg)).raw().toBuffer())).toBe(0);
  });
});

describe("WebP", () => {
  it("turns a simple lossy WebP into an extended one with the credits as XMP", async () => {
    const webp = await picture("webp", { quality: 92 });
    expect(webpChunks(webp)!.map((c) => c.type)).toEqual(["VP8 "]);
    const file = fileCredits([raul], { look: "silk" }, "AbC");
    const out = withWebpCredits(webp, file);
    const chunks = webpChunks(out)!;
    expect(chunks.map((c) => c.type)).toEqual(["VP8X", "VP8 ", "XMP "]);
    const header = chunks[0].data;
    expect(header[0] & 0x04).toBe(0x04);
    expect(header[4] | (header[5] << 8) | (header[6] << 16)).toBe(47);
    expect(header[7] | (header[8] << 8) | (header[9] << 16)).toBe(31);
    expect(new DataView(out.buffer, out.byteOffset).getUint32(4, true)).toBe(out.length - 8);
    const meta = await sharp(Buffer.from(out)).metadata();
    expect(meta.width).toBe(48);
    expect(meta.xmp?.toString()).toContain("After Shader Dial by @raul_dronca");
    expect(Buffer.compare(await sharp(Buffer.from(out)).raw().toBuffer(), await sharp(Buffer.from(webp)).raw().toBuffer())).toBe(0);
  });

  it("does the same for a lossless one, and escapes the XML", async () => {
    const webp = await picture("webp", { lossless: true });
    expect(webpChunks(webp)![0].type).toBe("VP8L");
    const out = withWebpCredits(webp, { software: "Inspora <tools> & more", author: null, source: null });
    expect(webpChunks(out)!.map((c) => c.type)).toEqual(["VP8X", "VP8L", "XMP "]);
    expect((await sharp(Buffer.from(out)).metadata()).xmp?.toString()).toContain("Inspora &lt;tools&gt; &amp; more");
    expect(xmpPacket({ software: "a", author: null, source: null })).not.toContain("dc:creator");
  });
});

describe("GIF", () => {
  it("makes a comment extension in sub-blocks of at most 255 bytes", () => {
    const text = "x".repeat(300);
    const block = gifComment(text);
    expect([...block.subarray(0, 3)]).toEqual([0x21, 0xfe, 255]);
    expect(block[3 + 255]).toBe(45);
    expect(block.at(-1)).toBe(0);
    expect(block.length).toBe(2 + 1 + 255 + 1 + 45 + 1);
  });
});
