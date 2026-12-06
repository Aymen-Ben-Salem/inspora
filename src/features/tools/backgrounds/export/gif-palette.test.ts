import { describe, expect, it } from "vitest";
import { PaletteIndex, type Rgb, clipPalette, ditherFrame, ditherSpread } from "./gif-palette";

/** A seeded random number generator, so a failure repeats. */
function random(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const bruteNearest = (palette: readonly Rgb[], r: number, g: number, b: number) => {
  let best = Infinity;
  for (const [pr, pg, pb] of palette) best = Math.min(best, (pr - r) ** 2 + (pg - g) ** 2 + (pb - b) ** 2);
  return best;
};

/** A horizontal gradient between two colours, RGBA. */
function gradient(width: number, height: number, from: Rgb, to: Rgb) {
  const rgba = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      const t = x / (width - 1);
      rgba.set([from[0] + (to[0] - from[0]) * t, from[1] + (to[1] - from[1]) * t, from[2] + (to[2] - from[2]) * t, 255], (y * width + x) * 4);
    }
  return rgba;
}

describe("the GIF palette", () => {
  it("finds the nearest colour exactly, as a search of every colour would", () => {
    const next = random(7);
    for (const size of [2, 16, 64, 256]) {
      const palette: Rgb[] = Array.from({ length: size }, () => [Math.floor(next() * 256), Math.floor(next() * 256), Math.floor(next() * 256)] as const);
      const index = new PaletteIndex(palette);
      for (let i = 0; i < 4000; i++) {
        const [r, g, b] = [Math.floor(next() * 256), Math.floor(next() * 256), Math.floor(next() * 256)];
        const found = palette[index.nearest(r, g, b)];
        // the same distance as the best (ties may pick either)
        expect((found[0] - r) ** 2 + (found[1] - g) ** 2 + (found[2] - b) ** 2).toBe(bruteNearest(palette, r, g, b));
        // and the cache answers the same the second time
        expect(palette[index.nearest(r, g, b)]).toEqual(found);
      }
    }
  });

  it("is made from frames across the clip, at most the colours asked for", () => {
    const frames = [gradient(200, 100, [10, 20, 40], [240, 200, 120]), gradient(200, 100, [80, 0, 120], [0, 160, 90])];
    for (const colours of [64, 128, 256]) {
      const palette = clipPalette(frames, colours);
      expect(palette.length).toBeLessThanOrEqual(colours);
      expect(palette.length).toBeGreaterThan(colours / 4);
      for (const c of palette) for (const v of c) expect(v).toBeGreaterThanOrEqual(0);
    }
  });

  it("dithers a gradient so its average colour stays true, and a flat palette colour stays flat", () => {
    const from: Rgb = [20, 40, 90];
    const to: Rgb = [230, 180, 140];
    const width = 256;
    const height = 64;
    const frame = gradient(width, height, from, to);
    const palette = clipPalette([frame], 64);
    const index = new PaletteIndex(palette);
    const spread = ditherSpread(palette);
    expect(spread).toBeGreaterThanOrEqual(2);
    expect(spread).toBeLessThanOrEqual(48);
    const out = ditherFrame(frame, width, height, index, spread);
    // every 8-pixel-wide column band averages to within a couple of levels of the source
    let worst = 0;
    for (let x0 = 0; x0 < width; x0 += 8) {
      const sum = [0, 0, 0];
      const want = [0, 0, 0];
      for (let y = 0; y < height; y++)
        for (let x = x0; x < x0 + 8; x++) {
          const c = palette[out[y * width + x]];
          const q = (y * width + x) * 4;
          for (let k = 0; k < 3; k++) {
            sum[k] += c[k];
            want[k] += frame[q + k];
          }
        }
      for (let k = 0; k < 3; k++) worst = Math.max(worst, Math.abs(sum[k] - want[k]) / (8 * height));
    }
    expect(worst).toBeLessThan(4);

    const flat = new Uint8ClampedArray(16 * 16 * 4);
    const colour = palette[palette.length >> 1];
    for (let i = 0; i < 256; i++) flat.set([...colour, 255], i * 4);
    const flatOut = ditherFrame(flat, 16, 16, index, 0);
    expect(new Set([...flatOut].map((i) => palette[i].join()))).toEqual(new Set([colour.join()]));
  });
});
