import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { type Blend, BLENDS, DEFAULT_MASK, MASK_GRID, type Mask } from "../../design";
import { bytesOf, type Harness, openHarness } from "../testing/browser";

// The compositor on the GPU: each blend mode against the W3C compositing formulas, opacity, and each mask kind read
// back as a picture (white over black shows the mask itself).

const W = 64, H = 40;
type Rgb = [number, number, number];

function picture(colour: (x: number, y: number) => Rgb, width = W, height = H): Uint8Array {
  const out = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      out.set([...colour(x, y), 255], (y * width + x) * 4);
    }
  }
  return out;
}

// two pictures that between them pair most levels of each channel with most others
const BELOW = picture((x, y) => [(x * 37 + y * 11) % 256, (x * 13 + y * 53) % 256, (x * 91 + y * 7) % 256]);
const TOP = picture((x, y) => [(x * 17 + y * 71) % 256, (x * 59 + y * 29) % 256, (x * 3 + y * 97) % 256]);
const RAMP = picture((x) => Array(3).fill(Math.round((x / (W - 1)) * 255)) as Rgb);

// the W3C formulas (https://www.w3.org/TR/compositing-1/#blending), on 0..1 channels
const lum = ([r, g, b]: Rgb) => 0.3 * r + 0.59 * g + 0.11 * b;
function clipColour(c: Rgb): Rgb {
  const l = lum(c), n = Math.min(...c), x = Math.max(...c);
  if (n < 0) c = c.map((v) => l + ((v - l) * l) / (l - n)) as Rgb;
  if (x > 1) c = c.map((v) => l + ((v - l) * (1 - l)) / (x - l)) as Rgb;
  return c;
}
const setLum = (c: Rgb, l: number) => clipColour(c.map((v) => v + l - lum(c)) as Rgb);
const hardLight = (b: number, s: number) => (s <= 0.5 ? b * 2 * s : 1 - (1 - b) * (1 - (2 * s - 1)));
const softLight = (b: number, s: number) => {
  if (s <= 0.5) return b - (1 - 2 * s) * b * (1 - b);
  const d = b <= 0.25 ? ((16 * b - 12) * b + 4) * b : Math.sqrt(b);
  return b + (2 * s - 1) * (d - b);
};
const each = (f: (b: number, s: number) => number) => (b: Rgb, s: Rgb) => b.map((v, i) => f(v, s[i])) as Rgb;
const W3C: Record<Blend, (b: Rgb, s: Rgb) => Rgb> = {
  "source-over": (_, s) => s,
  multiply: each((b, s) => b * s),
  screen: each((b, s) => b + s - b * s),
  overlay: each((b, s) => hardLight(s, b)),
  "soft-light": each(softLight),
  darken: each(Math.min),
  lighten: each(Math.max),
  difference: each((b, s) => Math.abs(b - s)),
  color: (b, s) => setLum(s, lum(b)),
  luminosity: (b, s) => setLum(b, lum(s)),
};

let harness: Harness;
beforeAll(async () => {
  harness = await openHarness();
}, 120_000);
afterAll(() => harness?.close());

const b64 = (bytes: Uint8Array) => Buffer.from(bytes).toString("base64");

async function compose(below: Uint8Array, top: Uint8Array, placement: { blend?: Blend; opacity?: number; mask?: Partial<Mask> }, ground = RAMP, width = W, height = H): Promise<Uint8Array> {
  const full = { blend: placement.blend ?? "source-over", opacity: placement.opacity ?? 1, mask: { ...DEFAULT_MASK, ...placement.mask } };
  return bytesOf(await harness.page.evaluate(([w, h, b, t, g, p]) => window.H.compose(w, h, b, t, g, p), [width, height, b64(below), b64(top), b64(ground), full] as const));
}

/** The mask itself, 0..1 a pixel: a white layer over black. */
async function maskOf(mask: Partial<Mask>, width = W, height = H): Promise<(x: number, y: number) => number> {
  const out = await compose(picture(() => [0, 0, 0], width, height), picture(() => [255, 255, 255], width, height), { mask }, picture((x) => Array(3).fill(Math.round((x / (width - 1)) * 255)) as Rgb, width, height), width, height);
  return (x, y) => out[(Math.round(y) * width + Math.round(x)) * 4] / 255;
}

/** The largest difference a channel between the GPU's result and one worked out here. */
function worst(out: Uint8Array, expected: (b: Rgb, s: Rgb) => Rgb): number {
  let most = 0;
  for (let i = 0; i < out.length; i += 4) {
    const b = [0, 1, 2].map((c) => BELOW[i + c] / 255) as Rgb, s = [0, 1, 2].map((c) => TOP[i + c] / 255) as Rgb;
    const e = expected(b, s);
    for (let c = 0; c < 3; c++) most = Math.max(most, Math.abs(out[i + c] - Math.round(Math.min(1, Math.max(0, e[c])) * 255)));
  }
  return most;
}

describe("the compositor", () => {
  it.each(BLENDS.map((b) => b.id))("%s follows the W3C formula", async (blend) => {
    expect(worst(await compose(BELOW, TOP, { blend }), W3C[blend])).toBeLessThanOrEqual(1);
  });

  it("mixes by opacity", async () => {
    expect(worst(await compose(BELOW, TOP, { opacity: 0.3 }), (b, s) => b.map((v, i) => v + (s[i] - v) * 0.3) as Rgb)).toBeLessThanOrEqual(1);
    expect(worst(await compose(BELOW, TOP, { blend: "multiply", opacity: 0.6 }), (b, s) => b.map((v, i) => v + (v * s[i] - v) * 0.6) as Rgb)).toBeLessThanOrEqual(1);
  });

  it("shows the whole layer with no mask, and hides it with None inverted", async () => {
    expect(worst(await compose(BELOW, TOP, {}), (_, s) => s)).toBe(0);
    expect(worst(await compose(BELOW, TOP, { mask: { invert: true } }), (b) => b)).toBe(0);
  });

  it("fades along its angle", async () => {
    const down = await maskOf({ kind: "fade" }); // 90°: shown at the top, gone at the bottom; at 0.5, soft 0.35
    expect(down(W / 2, 0)).toBe(1);
    expect(down(W / 2, H * 0.3)).toBe(1);
    expect(down(W / 2, H * 0.5)).toBeCloseTo(0.5, 1);
    expect(down(W / 2, H * 0.7)).toBe(0);
    expect(down(W / 2, H - 1)).toBe(0);
    for (let y = 1; y < H; y++) expect(down(W / 2, y)).toBeLessThanOrEqual(down(W / 2, y - 1));
    const right = await maskOf({ kind: "fade", fade: { angle: 0, at: 0.25, soft: 0.1 } }); // 0°: shown on the left
    expect(right(W * 0.1, H / 2)).toBe(1);
    expect(right(W * 0.4, H / 2)).toBe(0);
  });

  it("shows a spot, soft at its edge", async () => {
    const spot = await maskOf({ kind: "spot" }); // middle, r 0.32 of half the diagonal, soft 0.5
    expect(spot(W / 2, H / 2)).toBe(1);
    expect(spot(0, 0)).toBe(0);
    expect(spot(W - 1, H - 1)).toBe(0);
    const R = (0.32 * Math.hypot(W, H)) / 2;
    expect(spot(W / 2 + R * 0.75, H / 2)).toBeGreaterThan(0.2);
    expect(spot(W / 2 + R * 0.75, H / 2)).toBeLessThan(0.8);
    const left = await maskOf({ kind: "spot", spot: { x: 0.25, y: 0.5, r: 0.2, soft: 0 } });
    expect(left(W * 0.25, H / 2)).toBe(1);
    expect(left(W * 0.75, H / 2)).toBe(0);
  });

  it("shows painted cells at their level, smoothly", async () => {
    // the left half at full, a band at level 8 on the right, nothing below it
    const paint = Array.from({ length: MASK_GRID * MASK_GRID }, (_, i) => {
      const x = i % MASK_GRID, y = Math.floor(i / MASK_GRID);
      return x < MASK_GRID / 2 ? "f" : y < MASK_GRID / 2 ? "8" : "0";
    }).join("");
    const mask = await maskOf({ kind: "paint", paint });
    expect(mask(W * 0.2, H * 0.5)).toBe(1);
    expect(mask(W * 0.8, H * 0.2)).toBeCloseTo(8 / 15, 2);
    expect(mask(W * 0.8, H * 0.85)).toBe(0);
  });

  it("shows one band of the picture's light", async () => {
    // the ground is a ramp from black on the left to white on the right
    const shadows = await maskOf({ kind: "tone" }); // w 0.4, soft 0.4
    expect(shadows(W * 0.1, 0)).toBe(1);
    expect(shadows(W * 0.9, 0)).toBe(0);
    const highlights = await maskOf({ kind: "tone", tone: { band: "highlights", w: 0.4, soft: 0.4 } });
    expect(highlights(W * 0.1, 0)).toBe(0);
    expect(highlights(W * 0.9, 0)).toBe(1);
    const mids = await maskOf({ kind: "tone", tone: { band: "mids", w: 0.4, soft: 0.2 } });
    expect(mids(W * 0.05, 0)).toBe(0);
    expect(mids(W * 0.5, 0)).toBe(1);
    expect(mids(W * 0.95, 0)).toBe(0);
  });

  it.each<Partial<Mask>>([
    { kind: "fade" },
    { kind: "spot" },
    { kind: "tone" },
    { kind: "paint", paint: "f0".repeat((MASK_GRID * MASK_GRID) / 2) },
  ])("inverts the $kind mask exactly", async (mask) => {
    const plain = await compose(BELOW, TOP, { mask }), inverted = await compose(BELOW, TOP, { mask: { ...mask, invert: true } });
    let most = 0;
    for (let i = 0; i < plain.length; i += 4) {
      for (let c = 0; c < 3; c++) most = Math.max(most, Math.abs(plain[i + c] + inverted[i + c] - BELOW[i + c] - TOP[i + c]));
    }
    expect(most).toBeLessThanOrEqual(1);
  });

  it("keeps a mask in place at any size", async () => {
    const mask: Partial<Mask> = { kind: "spot", spot: { x: 0.3, y: 0.6, r: 0.4, soft: 0.6 } };
    const small = await maskOf(mask), big = await maskOf(mask, W * 2, H * 2);
    let most = 0;
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) most = Math.max(most, Math.abs(small(x, y) - (big(2 * x, 2 * y) + big(2 * x + 1, 2 * y + 1)) / 2));
    expect(most).toBeLessThan(0.05);
  });

  it("reported no errors", () => {
    expect(harness.errors).toEqual([]);
  });
});
