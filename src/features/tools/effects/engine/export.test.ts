import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { EFFECTS } from "../table";
import { bytesOf, type Harness, openHarness } from "./testing/browser";
import { difference, type Rgba } from "./testing/compare";
import type { JobSpec, LayerSpec } from "./testing/jobs";

// Exports through the real worker, in headless Chromium on SwiftShader (Image Effects ticket 15): each image format
// decoded back and set beside the render it came from, with its credits; the before-and-after's halves; the parts of
// a Split for X; a vector of each effect that has one, drawn by the browser beside the raster; ASCII's text; the zoom
// clip's frames; and a Cancel.

const W = 192, H = 128;
/** Vectors are compared larger, where their marks are pixels across. */
const VW = 768, VH = 512;
const CREDITS = { software: "Inspora Image Effects, https://www.inspora.design/tools/effects", author: "After Dots by @someone", source: "https://www.inspora.design/posts/dots" };
type Exported = { status: string; message?: string; files: { width: number; height: number; decoded: [number, number]; bytes: string; pixels: string }[]; progress: number[] };

let harness: Harness;
beforeAll(async () => {
  harness = await openHarness();
  const mono = await readFile(fileURLToPath(new URL("../../../../../public/tools/effects/fonts/dm-mono-400.woff2", import.meta.url)));
  harness.serve("/media/tools/effects/text-fonts/v1/dmmono/dmmono-400.woff2", mono, "font/woff2");
  expect(await harness.page.evaluate(() => window.H.picture({ url: "/card.png" }))).toMatchObject({ ok: true });
}, 120_000);
afterAll(() => harness?.close());

async function rendered(spec: JobSpec): Promise<Rgba> {
  const [ended] = (await harness.page.evaluate(([s]) => window.H.render([{ ...s, pixels: true }] as never), [spec] as const)) as unknown as { status: string; width: number; height: number; pixels: string }[];
  expect(ended.status).toBe("done");
  return { width: ended.width, height: ended.height, data: bytesOf(ended.pixels) };
}
const exportImage = (spec: JobSpec, image: object, options: { cancel?: boolean } = {}) =>
  harness.page.evaluate(([s, i, o]) => window.H.exportImage(s as never, i as never, o), [spec, image, options] as const) as Promise<Exported>;
const pixelsOf = (file: Exported["files"][number]): Rgba => ({ width: file.decoded[0], height: file.decoded[1], data: bytesOf(file.pixels) });

/** A part of a picture, x and y from its top left. */
function crop(image: Rgba, x: number, y: number, width: number, height: number): Rgba {
  const data = new Uint8Array(width * height * 4);
  for (let row = 0; row < height; row++) data.set(image.data.subarray(((y + row) * image.width + x) * 4, ((y + row) * image.width + x + width) * 4), row * width * 4);
  return { width, height, data };
}

/** A picture averaged down by k: what the eye compares, where a half-pixel shift of a fine mark doesn't count. */
function shrink(image: Rgba, k: number): Rgba {
  const width = Math.floor(image.width / k), height = Math.floor(image.height / k), data = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++)
      for (let c = 0; c < 4; c++) {
        let sum = 0;
        for (let j = 0; j < k; j++) for (let i = 0; i < k; i++) sum += image.data[((y * k + j) * image.width + x * k + i) * 4 + c];
        data[(y * width + x) * 4 + c] = Math.round(sum / (k * k));
      }
  return { width, height, data };
}

const STACK: JobSpec = {
  width: W,
  height: H,
  layers: [{ effect: "dither", values: { detail: 50 } }, { effect: "halftone", blend: "multiply", mask: { kind: "paint", paint: "f".repeat(2048) + "0".repeat(2048) } }],
  texts: [{ text: "HI", placement: "over", size: 0.3 }],
};

describe("image exports", () => {
  it("makes PNG exactly as the render, JPG and WebP close to it, text and painted mask included, each with its credits", async () => {
    const render = await rendered(STACK);
    for (const [format, most] of [["png", 0], ["jpg", 4], ["webp", 4]] as const) {
      const out = await exportImage(STACK, { format, compare: false, parts: null, credits: CREDITS });
      expect(out.status, format).toBe("done");
      const [file] = out.files;
      expect(file.decoded, format).toEqual([W, H]);
      expect(difference(pixelsOf(file), render).mean, format).toBeLessThanOrEqual(most);
      const text = Buffer.from(bytesOf(file.bytes)).toString("latin1");
      expect(text, format).toContain("After Dots by @someone");
      expect(text, format).toContain("https://www.inspora.design/posts/dots");
    }
  });

  it("puts the picture on the left half and the effect on the right, a white line between and labels at the top", async () => {
    const spec: JobSpec = { width: W, height: H, layers: [{ effect: "halftone", values: { detail: 30 } }] };
    const effect = await rendered(spec), plain = await rendered({ ...spec, layers: [] });
    const out = await exportImage(spec, { format: "png", compare: true, parts: null, credits: null });
    const both = pixelsOf(out.files[0]), mid = W / 2, below = 40; // the labels sit above `below`
    expect(difference(crop(both, 0, below, mid - 8, H - below), crop(plain, 0, below, mid - 8, H - below)).mean).toBe(0);
    expect(difference(crop(both, mid + 8, below, mid - 8, H - below), crop(effect, mid + 8, below, mid - 8, H - below)).mean).toBe(0);
    const line = crop(both, mid - 1, 0, 2, H).data;
    expect(Math.min(...line.filter((_, i) => i % 4 !== 3))).toBeGreaterThan(240);
    // the labels: something drawn at the top of each half that neither picture has there
    expect(difference(crop(both, mid - 60, 2, 50, 20), crop(plain, mid - 60, 2, 50, 20)).mean).toBeGreaterThan(5);
    expect(difference(crop(both, mid + 10, 2, 50, 20), crop(effect, mid + 10, 2, 50, 20)).mean).toBeGreaterThan(5);
  });

  it("cuts a Split for X's parts from one strip, leaving out the gaps between them", async () => {
    const part = { width: 60, height: 120 }, gap = 3, lefts = [0, part.width + gap, 2 * (part.width + gap)], strip: JobSpec = { width: 186, height: 120, layers: [{ effect: "lines" }] };
    const whole = await rendered(strip);
    const out = await exportImage(strip, { format: "png", compare: false, parts: { ...part, lefts }, credits: CREDITS });
    expect(out.files.map((f) => f.decoded)).toEqual([[60, 120], [60, 120], [60, 120]]);
    out.files.forEach((file, i) => expect(difference(pixelsOf(file), crop(whole, lefts[i], 0, 60, 120)).mean, `part ${i + 1}`).toBe(0));
  });

  it("stops when cancelled", async () => {
    const slow: JobSpec = { width: 1600, height: 1200, layers: [{ effect: "paint", values: { brush: 0.9 } }, { effect: "focus", values: { amount: 0.9 } }] };
    expect((await exportImage(slow, { format: "png", compare: false, parts: null, credits: null }, { cancel: true })).status).toBe("cancelled");
  });
});

describe("vector exports", () => {
  const vector = (layer: LayerSpec, format: "svg" | "txt", about = {}) =>
    harness.page.evaluate(([l, f, a, w, h]) => window.H.exportVector(l as never, w, h, f, a), [layer, format, about, VW, VH] as const) as Promise<{ status: string; message?: string; text?: string; refused?: boolean; pixels?: string }>;

  it("draws each vector effect's own marks, a file the browser reads and draws as the render does", async () => {
    const vectors = EFFECTS.filter((e) => e.files.includes("svg"));
    expect(vectors).toHaveLength(10);
    for (const entry of vectors) {
      const layer: LayerSpec = { effect: entry.id };
      const out = await vector(layer, "svg", { title: `${entry.name} <&>`, description: "After Dots by @someone" });
      expect(out.status, entry.id).toBe("done");
      expect(out.refused, entry.id).toBe(false);
      expect(out.text, entry.id).not.toMatch(/<script|href|https?:\/\/(?!www\.w3\.org\/2000\/svg")/);
      expect(out.text, entry.id).toContain(`<title>${entry.name} &lt;&amp;&gt;</title>`);
      // edges are smoothed differently, and grain stays out of a vector: close, not equal
      const raster = await rendered({ width: VW, height: VH, layers: [layer] });
      const off = difference(shrink({ width: VW, height: VH, data: bytesOf(out.pixels!) }, 4), shrink(raster, 4)).mean;
      // ASCII's type is drawn a little bolder on the stage, and a pixel apart: see effects/ascii.ts
      expect(off, entry.id).toBeLessThan(entry.id === "ascii" ? 25 : 6);
    }
  }, 120_000);

  it("writes ASCII as text, a line a row", async () => {
    const out = await vector({ effect: "ascii", values: { detail: 24 } }, "txt");
    expect(out.status).toBe("done");
    const lines = out.text!.split("\n");
    expect(lines).toHaveLength(25); // 24 rows, and the file's last line break
    expect(out.text).toMatch(/\S/);
  });

  it("refuses a vector of an effect made of pixels", async () => {
    expect(await vector({ effect: "pixel" }, "svg")).toMatchObject({ status: "failed", message: "Pixel has no SVG version." });
  });
});

describe("the zoom clip", () => {
  const frame = (spec: JobSpec, scale: number, view: { x: number; y: number; w: number; h: number }) =>
    harness.page.evaluate(([s, k, v]) => window.H.clipFrame(s as never, k, v), [spec, scale, view] as const) as Promise<{ status: string; width: number; height: number; pixels: string }>;

  it("draws the design once, larger, and shows the part of it the camera is on", async () => {
    const spec: JobSpec = { width: W, height: H, layers: [{ effect: "halftone", values: { detail: 20 } }] };
    const large = await rendered({ ...spec, width: W * 2, height: H * 2 });
    // the top-left quarter of the larger design, at the clip's size: that quarter's pixels as they are
    const corner = await frame(spec, 2, { x: 0, y: 0, w: 0.5, h: 0.5 });
    expect(corner.status).toBe("done");
    expect(difference({ width: W, height: H, data: bytesOf(corner.pixels) }, crop(large, 0, 0, W, H)).mean).toBeLessThan(1);
    // the whole of it: the larger design brought down to the clip's size
    const whole = await frame(spec, 2, { x: 0, y: 0, w: 1, h: 1 });
    expect(difference({ width: W, height: H, data: bytesOf(whole.pixels) }, await rendered(spec)).mean).toBeLessThan(20);
  });
});

it("reported no errors", () => {
  expect(harness.errors).toEqual([]);
});
