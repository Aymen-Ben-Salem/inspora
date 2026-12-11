import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { bytesOf, type Harness, openHarness } from "../testing/browser";
import { difference, type Rgba, stored } from "../testing/compare";

// The tone pass on the GPU: Chroma's lens split, Glow, Vignette and Grain, each alone on simple pictures, and all
// four on the test card against a stored result.

const W = 120, H = 80;
type Tone = { glow: number; chroma: number; vignette: number; grain: number };
const NONE: Tone = { glow: 0, chroma: 0, vignette: 0, grain: 0 };
const PAPER: [number, number, number] = [245, 240, 230];

function picture(colour: (x: number, y: number) => number[]): Uint8Array {
  const out = new Uint8Array(W * H * 4);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) out.set([...colour(x, y), 255], (y * W + x) * 4);
  return out;
}
const GREY = picture(() => [128, 128, 128]);
const WHITE = picture(() => [255, 255, 255]);
// a white square on black, right of the middle
const SQUARE = picture((x, y) => (x >= 80 && x < 100 && y >= 30 && y < 50 ? [255, 255, 255] : [0, 0, 0]));

let harness: Harness;
beforeAll(async () => {
  harness = await openHarness();
}, 120_000);
afterAll(() => harness?.close());

async function tone(pixels: Uint8Array, t: Partial<Tone>): Promise<Rgba> {
  const b64 = Buffer.from(pixels).toString("base64");
  const out = await harness.page.evaluate(([p, to, paper]) => window.H.tone(120, 80, p, to, paper), [b64, { ...NONE, ...t }, PAPER] as const);
  return { width: W, height: H, data: bytesOf(out) };
}
const at = (p: Rgba, x: number, y: number) => Array.from(p.data.subarray((y * p.width + x) * 4, (y * p.width + x) * 4 + 3));
const mean = (p: Rgba) => p.data.reduce((s, v, i) => (i % 4 === 3 ? s : s + v), 0) / (p.width * p.height * 3);

describe("the tone pass", () => {
  it("leaves the picture alone when nothing is on", async () => {
    expect(difference(await tone(SQUARE, {}), { width: W, height: H, data: SQUARE }).mean).toBe(0);
  });

  it("darkens the corners with Vignette, toward the paper's deep tone, and leaves the middle", async () => {
    const out = await tone(GREY, { vignette: 1 });
    expect(at(out, W / 2, H / 2)).toEqual([128, 128, 128]);
    const corner = at(out, 0, 0);
    expect(corner[0]).toBeLessThan(100);
    expect(corner[2]).toBeLessThan(corner[0]); // warm paper: blue goes deepest
    expect(at(out, W - 1, H - 1)).toEqual(corner);
  });

  it("adds Grain without moving the picture's light, the same each time", async () => {
    const a = await tone(GREY, { grain: 0.6 }), b = await tone(GREY, { grain: 0.6 });
    expect(difference(a, b).mean).toBe(0);
    expect(Math.abs(mean(a) - 128)).toBeLessThan(3);
    const spread = Math.sqrt(a.data.reduce((s, v, i) => (i % 4 === 3 ? s : s + (v - 128) ** 2), 0) / (W * H * 3));
    expect(spread).toBeGreaterThan(4);
  });

  it("lets light spill around bright parts with Glow", async () => {
    const out = await tone(SQUARE, { glow: 1 });
    expect(at(out, 90, 40)).toEqual([255, 255, 255]);
    const near = at(out, 104, 40), far = at(out, 10, 10);
    expect(near[1]).toBeGreaterThan(20);
    expect(far[1]).toBeLessThan(near[1]);
  });

  // His Glow judges the frame dark or light by its mean light: a dark frame glows from every mark, a light one from its
  // highlights only. The mean is of the whole frame, at sizes that aren't powers of two too. A mid grey square in the
  // top left corner of a black frame makes a dark frame, but the last mip level at 120 x 80 holds about that corner
  // alone, and read from there the frame counted as light and the grey got no glow.
  it("judges the frame dark or light by all of it with Glow", async () => {
    const corner = picture((x, y) => (x < 64 && y < 64 ? [100, 100, 100] : [0, 0, 0]));
    const out = await tone(corner, { glow: 1 });
    expect(at(out, 32, 32)[1]).toBeGreaterThan(160);
  });

  it("splits colour toward the frame's edges with Chroma, blue widest, and keeps white white", async () => {
    expect(difference(await tone(WHITE, { chroma: 1 }), { width: W, height: H, data: WHITE }).mean).toBe(0);
    const out = await tone(SQUARE, { chroma: 1 });
    expect(at(out, 90, 40)).toEqual([255, 255, 255]);
    const outside = at(out, 100, 40); // just past the edge away from the middle: the widest copy reaches it
    expect(outside[2]).toBeGreaterThan(outside[0]);
    const inside = at(out, 80, 40); // the edge toward the middle: the widest copy has moved off it
    expect(inside[0]).toBeGreaterThan(inside[2]);
  });

  it("draws all four on the card as stored", async () => {
    const card = bytesOf(await harness.page.evaluate(() => window.H.ground(120, 80)));
    const out = await tone(card, { glow: 0.4, chroma: 0.5, vignette: 0.5, grain: 0.4 });
    const diff = difference(out, await stored(fileURLToPath(new URL("./results/tone-all.png", import.meta.url)), out));
    expect(diff.mean).toBeLessThan(1);
    expect(diff.off).toBeLessThan(0.005);
    expect(harness.errors).toEqual([]);
  });
});
