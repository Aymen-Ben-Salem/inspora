import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { bytesOf, type Harness, openHarness } from "../testing/browser";

// gpu.marks: specks and rectangles against the CPU's own way of laying them down one after another (his Dust specks,
// a canvas's fillRect), and strokes by what a round-capped line covers and adds.

const W = 12, H = 8, GROUND = [240, 240, 240, 255];
const clamp01 = (v: number) => Math.min(1, Math.max(0, v));

/** Specks or rectangles laid down on the CPU, rounding to bytes after each, as a canvas's ImageData does. */
function reference(kind: "specks" | "rects" | ("specks" | "rects")[], marks: readonly number[]): Uint8ClampedArray {
  const d = new Uint8ClampedArray(W * H * 4).map((_, i) => GROUND[i % 4]);
  for (let p = 0; p < marks.length; p += 9) {
    const [cx, cy, w, h, , opacity, r, g, b] = marks.slice(p, p + 9), specks = (typeof kind === "string" ? kind : kind[p / 9]) === "specks";
    const a0 = opacity * (specks ? Math.min(1, w * h) : 1), tx = specks && w < 1 ? 1 - w : 0, ty = specks && h < 1 ? 1 - h : 0;
    const x0 = Math.max(0, Math.floor(cx - w / 2)), x1 = Math.min(W - 1, Math.ceil(cx + w / 2) - 1), y0 = Math.max(0, Math.floor(cy - h / 2)), y1 = Math.min(H - 1, Math.ceil(cy + h / 2) - 1);
    for (let y = y0; y <= y1; y++)
      for (let x = x0; x <= x1; x++) {
        const a = a0 * clamp01(Math.min(x + 1, cx + w / 2) - Math.max(x, cx - w / 2) + tx) * clamp01(Math.min(y + 1, cy + h / 2) - Math.max(y, cy - h / 2) + ty), o = (y * W + x) * 4;
        d[o] += (r - d[o]) * a;
        d[o + 1] += (g - d[o + 1]) * a;
        d[o + 2] += (b - d[o + 2]) * a;
      }
  }
  return d;
}

let harness: Harness;
beforeAll(async () => {
  harness = await openHarness();
}, 120_000);
afterAll(() => harness?.close());

type Atlas = { width: number; height: number; pixels: number[]; cell: [number, number]; per: number };
const drawn = async (kind: "specks" | "rects" | "strokes" | "sprites" | number[], marks: number[], blend: "over" | "add" = "over", ground = GROUND, atlas?: Atlas) =>
  bytesOf(await harness.page.evaluate(([w, h, g, k, m, b, a]) => window.H.marks(w, h, g, k, m, b, a), [W, H, ground, kind, marks, blend, atlas] as const));
const worst = (a: ArrayLike<number>, b: ArrayLike<number>) => Array.from(a).reduce((m, v, i) => Math.max(m, Math.abs(v - b[i])), 0);

describe("marks laid over a surface", () => {
  it.each([
    ["a speck on whole pixels", [4, 3, 2, 2, 0, 1, 200, 30, 40]],
    ["a speck between pixels, half opaque", [5.3, 4.6, 3.2, 3.2, 0, 0.5, 20, 60, 220]],
    ["a speck under a pixel", [2.4, 2.7, 0.4, 0.4, 0, 0.9, 0, 0, 0]],
    ["a speck across the edge", [0.5, 7.2, 3, 3, 0, 1, 10, 200, 10]],
    ["two specks overlapping, the later on top", [6, 4, 4, 4, 0, 0.8, 255, 0, 0, 7, 4.5, 3, 3, 0, 0.7, 0, 0, 255]],
  ])("lays %s as the CPU does", async (_, marks) => {
    expect(worst(await drawn("specks", marks), reference("specks", marks))).toBeLessThanOrEqual(1);
  });

  it.each([
    ["a rectangle between pixels", [5.3, 4.6, 3.2, 2.24, 0, 0.6, 20, 60, 220]],
    ["a rectangle under a pixel, by its area", [2.5, 2.5, 0.5, 0.35, 0, 1, 0, 0, 0]],
  ])("lays %s as a canvas fills it", async (_, marks) => {
    expect(worst(await drawn("rects", marks), reference("rects", marks))).toBeLessThanOrEqual(1);
  });

  it("adds a stroke with round caps: full inside, a part at its caps, nothing past them", async () => {
    const black = [0, 0, 0, 255], px = await drawn("strokes", [3, 4, 9, 4, 2, 0.5, 200, 100, 40], "add", black), at = (x: number, y: number) => Array.from(px.slice((y * W + x) * 4, (y * W + x) * 4 + 3));
    expect(at(6, 3)).toEqual([100, 50, 20]);
    expect(at(6, 4)).toEqual([100, 50, 20]);
    expect(at(9, 3)[0]).toBeGreaterThan(0); // the cap: its centre 0.71 px from the end, within the radius of 1
    expect(at(9, 3)[0]).toBeLessThan(100);
    expect(at(2, 4)[0]).toBeGreaterThan(0);
    expect(at(10, 4)).toEqual([0, 0, 0]);
    expect(at(6, 1)).toEqual([0, 0, 0]);
  });

  it("adds a sprite's atlas cell, by its own colour and opacity, where it is drawn", async () => {
    // two cells of 2 × 2: white, then clear
    const atlas: Atlas = { width: 4, height: 2, pixels: [...Array(8)].flatMap((_, i) => (i % 4 < 2 ? [255, 255, 255, 255] : [0, 0, 0, 0])), cell: [2, 2], per: 2 };
    const black = [0, 0, 0, 255], px = await drawn("sprites", [3, 3, 2, 2, 0, 0.5, 255, 128, 0, 8, 3, 2, 2, 1, 1, 255, 255, 255], "add", black, atlas);
    const at = (x: number, y: number) => Array.from(px.slice((y * W + x) * 4, (y * W + x) * 4 + 3));
    for (const [x, y] of [[2, 2], [3, 2], [2, 3], [3, 3]]) expect(at(x, y)).toEqual([128, 64, 0]);
    expect(at(4, 3)).toEqual([0, 0, 0]);
    expect(at(8, 3)).toEqual([0, 0, 0]); // the clear cell adds nothing
  });

  it("mixes kinds in one draw, a kind a mark, each laid in its turn", async () => {
    const marks = [5.3, 4.6, 3.2, 2.24, 0, 0.6, 20, 60, 220, 2.4, 2.7, 0.4, 0.4, 0, 0.9, 0, 0, 0, 6, 4, 4, 4, 0, 0.8, 255, 0, 0, 7, 4.5, 3, 3, 0, 0.7, 0, 0, 255];
    const kinds = ["rects", "specks", "specks", "rects"] as const;
    expect(worst(await drawn(kinds.map((k) => (k === "specks" ? 0 : 1)), marks), reference([...kinds], marks))).toBeLessThanOrEqual(1);
  });

  it("lays a mixed draw's sprites and strokes in order, the later over the earlier", async () => {
    const atlas: Atlas = { width: 2, height: 2, pixels: [...Array(4)].flatMap(() => [255, 255, 255, 255]), cell: [2, 2], per: 1 };
    // a red sprite, a blue stroke across it, then a green sprite over the stroke's right end
    const px = await drawn([3, 2, 3], [4, 4, 4, 4, 0, 1, 255, 0, 0, 2, 4, 8, 4, 2, 1, 0, 0, 255, 8, 4, 2, 2, 0, 1, 0, 255, 0], "over", GROUND, atlas);
    const at = (x: number, y: number) => Array.from(px.slice((y * W + x) * 4, (y * W + x) * 4 + 3));
    expect(at(3, 2)).toEqual([255, 0, 0]);
    expect(at(4, 3)).toEqual([0, 0, 255]);
    expect(at(8, 3)).toEqual([0, 255, 0]);
    expect(at(10, 3)).toEqual([240, 240, 240]);
  });

  it("leaves the alpha channel as it was", async () => {
    const px = await drawn("specks", [6, 4, 4, 4, 0, 0.5, 0, 0, 0]);
    for (let i = 3; i < px.length; i += 4) expect(px[i]).toBe(255);
  });
});

describe("polygons painted each in its colour", () => {
  const painted = async (polygons: (number[] | null)[], rgb: number[], most?: number) => bytesOf(await harness.page.evaluate(([w, h, p, c, m]) => window.H.paint(w, h, p, c, m), [W, H, polygons, rgb, most] as const));
  const at = (px: Uint8Array, x: number, y: number) => Array.from(px.slice((y * W + x) * 4, (y * W + x) * 4 + 4));

  it("fills each polygon in its colour, leaves the rest clear and goes over a missing one", async () => {
    const px = await painted([[1, 1, 5, 1, 5, 5, 1, 5], null, [7, 1, 11, 1, 11, 7]], [1, 0, 0, 0, 0, 0, 0, 0.5, 1]);
    expect(at(px, 2, 2)).toEqual([255, 0, 0, 255]);
    expect(at(px, 10, 2)).toEqual([0, 128, 255, 255]);
    expect(at(px, 6, 6)).toEqual([0, 0, 0, 0]);
  });

  it("antialiases an edge between pixels, premultiplied, and leaves no seam where two meet", async () => {
    const px = await painted([[0, 0, 6, 0, 6, 8, 0, 8], [6, 0, 12, 0, 12, 8, 6, 8]], [1, 1, 1, 1, 1, 1]);
    expect(at(px, 5, 4)).toEqual([255, 255, 255, 255]);
    expect(at(px, 6, 4)).toEqual([255, 255, 255, 255]);
    const edge = await painted([[0, 0, 4.5, 0, 4.5, 8, 0, 8]], [1, 1, 1]), half = at(edge, 4, 3);
    expect(half[3]).toBeGreaterThan(90);
    expect(half[3]).toBeLessThan(165);
    expect(Math.abs(half[0] - half[3])).toBeLessThanOrEqual(1);
  });

  it("paints a large picture in bands of rows as it would in one", async () => {
    // a band's own scale can move a sample on an edge: one sample in eight is 32 levels
    const polygons = [[0.5, 0.3, 11.2, 2.1, 9.4, 4.6, 1.3, 3.2], [0.4, 4.4, 9.6, 5.1, 7.5, 7.8]], rgb = [1, 0.5, 0, 0, 0.3, 1];
    const bands = await painted(polygons, rgb, W * 3), one = await painted(polygons, rgb);
    expect(worst(bands, one)).toBeLessThanOrEqual(32);
    expect(bands.reduce((n, v, i) => n + Math.abs(v - one[i]), 0) / bands.length).toBeLessThan(1);
  });
});
