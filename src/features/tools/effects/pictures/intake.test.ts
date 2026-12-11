import sharp from "sharp";
import { describe, expect, it } from "vitest";
import { limitsFor, MAX_FILE_BYTES } from "../engine/limits";
import { type Decoded, scaledNote, TILE_SIDE, takeIn } from "./intake";

// The intake as the worker runs it, with sharp standing in for the browser's decoder.

const computer = limitsFor("computer");
const handheld = limitsFor("handheld");

const make = (format: "png" | "jpeg" | "webp" | "gif" | "avif", width: number, height: number, orientation?: number) => {
  let image = sharp({ create: { width, height, channels: 3, background: { r: 200, g: 120, b: 40 } } }).toFormat(format);
  if (orientation) image = image.withMetadata({ orientation });
  return image.toBuffer().then((b) => new Blob([new Uint8Array(b)]));
};

/** Decodes as a browser can: the first frame, turned as the file says, then scaled to `width`. */
async function decode(file: Blob, width: number): Promise<Decoded<string> | null> {
  try {
    const { info } = await sharp(new Uint8Array(await file.arrayBuffer())).rotate().resize({ width }).toBuffer({ resolveWithObject: true });
    return { width: info.width, height: info.height, tile: `tile ${info.width}×${info.height}` };
  } catch {
    return null;
  }
}

const take = (file: Blob, limits = computer) => takeIn(file, limits, { decode });

describe("taking a picture in", () => {
  it("opens each of the five types, with its size, a tile and a fingerprint", async () => {
    for (const format of ["png", "jpeg", "webp", "gif", "avif"] as const) {
      const result = await take(await make(format, 640, 400));
      expect(result, format).toMatchObject({ ok: true, type: format, width: 640, height: 400, used: { width: 640, height: 400 }, scaled: false, tile: `tile ${TILE_SIDE}×300` });
      if (result.ok) expect(result.hash, format).toMatch(/^[0-9a-f]{64}$/);
    }
  });

  it("gives the same fingerprint to the same file, and another to a different one", async () => {
    const a = await make("png", 64, 64), b = await make("png", 64, 65);
    const [first, again, other] = await Promise.all([take(a), take(new Blob([await a.arrayBuffer()])), take(b)]);
    expect(first.ok && again.ok && first.hash === again.hash).toBe(true);
    expect(first.ok && other.ok && first.hash !== other.hash).toBe(true);
  });

  it("knows a photo turned by its camera: the size is the picture as seen", async () => {
    // stored 600 × 400, shown turned a quarter (EXIF orientation 6)
    const result = await take(await make("jpeg", 600, 400, 6));
    expect(result).toMatchObject({ ok: true, width: 400, height: 600 });
  });

  it("scales a picture larger than the device takes, and says so", async () => {
    const wide = await make("png", 5000, 2500);
    expect(await take(wide, handheld)).toMatchObject({ ok: true, width: 5000, height: 2500, used: { width: 4096, height: 2048 }, scaled: true });
    expect(await take(wide, computer)).toMatchObject({ ok: true, used: { width: 5000, height: 2500 }, scaled: false });
    expect(scaledNote({ width: 4096, height: 2048 })).toBe("Your picture is larger than this device can work on, so it’s used at 4096 × 2048.");
  });

  it("refuses what isn't a picture it opens, by its bytes and not its name", async () => {
    const result = await take(new File(["<svg xmlns='http://www.w3.org/2000/svg'/>"], "photo.png", { type: "image/png" }));
    expect(result).toMatchObject({ ok: false, problem: { code: "unsupported" } });
    if (!result.ok) expect(result.problem.message).toMatch(/PNG, JPEG, WebP, GIF or AVIF/);
  });

  it("refuses a broken file: a cut-off header, or data that won't decode", async () => {
    const png = new Uint8Array(await (await make("png", 32, 32)).arrayBuffer());
    expect(await take(new Blob([png.slice(0, 20)]))).toMatchObject({ ok: false, problem: { code: "broken" } });
    // the header is whole, the picture's data is not there
    expect(await take(new Blob([png.slice(0, 40)]))).toMatchObject({ ok: false, problem: { code: "broken" } });
  });

  it("refuses a file over 40 MB without reading it", async () => {
    let read = false;
    const big = { size: MAX_FILE_BYTES + 1, arrayBuffer: () => ((read = true), Promise.resolve(new ArrayBuffer(0))) } as unknown as Blob;
    expect(await take(big)).toMatchObject({ ok: false, problem: { code: "file-too-large" } });
    expect(read).toBe(false);
  });

  it("refuses a picture with more pixels than the device can decode, before decoding it", async () => {
    // a real JPEG's header told it is 10667 × 6000 (64 megapixels)
    const photo = new Uint8Array(await (await make("jpeg", 64, 64)).arrayBuffer());
    const sof = photo.findIndex((v, i) => v === 0xff && photo[i + 1] === 0xc0);
    new DataView(photo.buffer).setUint16(sof + 5, 6000);
    new DataView(photo.buffer).setUint16(sof + 7, 10_667);
    let decoded = false;
    const watched = (file: Blob, width: number) => ((decoded = true), decode(file, width));
    expect(await takeIn(new Blob([photo]), handheld, { decode: watched })).toMatchObject({ ok: false, problem: { code: "too-many-pixels" } });
    expect(decoded).toBe(false);
  });

  it("turns a decoder that fails or throws into the broken-file message", async () => {
    const file = await make("png", 32, 32);
    expect(await takeIn(file, computer, { decode: () => Promise.reject(new Error("no")) })).toMatchObject({ ok: false, problem: { code: "broken" } });
  });
});
