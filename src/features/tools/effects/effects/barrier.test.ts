import { describe, expect, it } from "vitest";
import type { Subject } from "../engine/helpers/subject";
import { framesOf, gridOf, inkSplit, placeBarrier, printGrid } from "./barrier";

describe("gridOf", () => {
  const size = (width: number, height: number) => ({ width, height });

  it("reads the picture at up to 720 rows, in the frame's shape, softened a cell for every 333 rows", () => {
    expect(gridOf(size(1600, 900), size(1600, 900))).toEqual({ cols: 1280, rows: 720, q: 0.8, radius: 2 });
    expect(gridOf(size(400, 300), size(400, 300))).toEqual({ cols: 400, rows: 300, q: 1, radius: 1 });
    expect(gridOf(size(8192, 4608), size(8192, 4608))).toMatchObject({ rows: 720, radius: 2 });
  });

  it("lays a draft's grid out at the draft's own pixels where those are coarser, its blur scaled to match", () => {
    expect(gridOf(size(1600, 900), size(800, 450))).toEqual({ cols: 800, rows: 450, q: 0.5, radius: 1 });
    expect(gridOf(size(1000, 600), size(500, 300))).toEqual({ cols: 500, rows: 300, q: 0.5, radius: 1 });
  });

  it("keeps the full render's grid for a draft whose pixels are finer, or where its blur is a single cell", () => {
    expect(gridOf(size(3200, 1800), size(1600, 900))).toEqual({ cols: 1280, rows: 720, q: 0.4, radius: 2 });
    expect(gridOf(size(400, 300), size(200, 150))).toEqual({ cols: 400, rows: 300, q: 1, radius: 1 });
  });
});

describe("framesOf", () => {
  const W = 1600, H = 900, q = 0.8;
  // where frame k reads the print's point (x, y), in grid cells
  const at = (f: Float32Array, k: number, x: number, y: number) => [f[k * 8] * x + f[k * 8 + 1] * y + f[k * 8 + 2], f[k * 8 + 4] * x + f[k * 8 + 5] * y + f[k * 8 + 6]];

  it("shows the middle frame unmoved, and steps the others either side of it", () => {
    for (const motion of ["shift", "rise", "zoom", "turn"]) {
      const f = framesOf(motion, 5, 0.5, W, H, q);
      const [x, y] = at(f, 2, 300, 200);
      expect(x).toBeCloseTo(240, 4);
      expect(y).toBeCloseTo(160, 4);
    }
  });

  it("runs across, hops up and down, zooms about the middle or turns about it", () => {
    const run = framesOf("shift", 3, 1, W, H, q), hop = framesOf("rise", 3, 1, W, H, q);
    expect(at(run, 2, 300, 200)[0]).toBeCloseTo((300 - 0.07 * H) * q, 4);
    expect(at(hop, 0, 300, 200)[1]).toBeCloseTo((200 - 0.06 * H) * q, 4);
    const zoom = framesOf("zoom", 3, 1, W, H, q);
    expect(at(zoom, 2, W / 2, H / 2)).toEqual([expect.closeTo((W / 2) * q, 4), expect.closeTo((H / 2) * q, 4)]);
    expect(at(zoom, 2, W, H / 2)[0]).toBeCloseTo((W / 2 + W / 2 / 1.12) * q, 3);
    const turn = framesOf("turn", 3, 1, W, H, q), [x, y] = at(turn, 2, W / 2 + 100, H / 2);
    expect(Math.hypot(x / q - W / 2, y / q - H / 2)).toBeCloseTo(100, 3);
    expect(Math.atan2(y / q - H / 2, x / q - W / 2)).toBeCloseTo((-14 * Math.PI) / 180, 4);
  });

  it("holds still at Step 0", () => {
    const f = framesOf("zoom", 4, 0, W, H, q);
    for (let k = 0; k < 4; k++) expect(at(f, k, 500, 300)).toEqual([expect.closeTo(400, 4), expect.closeTo(240, 4)]);
  });
});

// A subject grid of 96 × 54 cells, cell by cell.
const COLS = 96, ROWS = 54;
function subject(conf: number, at: (x: number, y: number) => number): Subject {
  const mask = new Float32Array(COLS * ROWS);
  for (let j = 0; j < ROWS; j++) for (let i = 0; i < COLS; i++) mask[j * COLS + i] = at((i + 0.5) / COLS, (j + 0.5) / ROWS);
  return { cx: 0.5, cy: 0.5, x0: 0, x1: 1, y0: 0, y1: 1, area: 0.2, conf, mask, cols: COLS, rows: ROWS };
}

describe("placeBarrier", () => {
  it("lays the barrier over the subject from its side, the edge beside it, not through it", () => {
    const left = placeBarrier(subject(1, (x) => (x > 0.15 && x < 0.45 ? 1 : 0)), 0.5);
    expect(left.right).toBe(false);
    expect(left.cover).toBeGreaterThanOrEqual(0.47);
    expect(left.cover).toBeLessThanOrEqual(0.78);
    const right = placeBarrier(subject(1, (x) => (x > 0.6 && x < 0.85 ? 1 : 0)), 0.5);
    expect(right.right).toBe(true);
    expect(1 - right.cover).toBeLessThanOrEqual(0.57);
  });

  it("eases back to Cover from the left on a busy picture, and keeps Cover with no subject", () => {
    const busy = placeBarrier(subject(0.1, (x) => (x > 0.6 ? 1 : 0)), 0.3);
    expect(busy.right).toBe(false);
    expect(Math.abs(busy.cover - 0.3)).toBeLessThan(0.06);
    expect(placeBarrier(null, 0.62)).toEqual({ cover: 0.62, right: false });
    expect(placeBarrier(subject(0, () => 1), 0.62)).toEqual({ cover: 0.62, right: false });
  });
});

describe("inkSplit", () => {
  it("splits figure from ground between the picture's two tones, kept off the extremes", () => {
    const two = Float32Array.from({ length: 1000 }, (_, i) => (i < 400 ? 0.2 : 0.8));
    const cut = inkSplit(two);
    expect(cut).toBeGreaterThan(0.2);
    expect(cut).toBeLessThan(0.8);
    expect(inkSplit(Float32Array.from({ length: 100 }, () => 0.05))).toBeGreaterThanOrEqual(0.32);
    expect(inkSplit(Float32Array.from({ length: 100 }, (_, i) => (i < 50 ? 0.9 : 0.97)))).toBeLessThanOrEqual(0.68);
  });
});

describe("printGrid", () => {
  const cols = 40, rows = 30;
  // a light disc on a dark ground, the subject the disc
  const field = Float32Array.from({ length: cols * rows }, (_, k) => (Math.hypot((k % cols) - 20, Math.floor(k / cols) - 15) < 8 ? 0.85 : 0.2));
  const disc = (conf: number) => subject(conf, (x, y) => (Math.hypot((x - 0.5) * 40, (y - 0.5) * 30) < 8 ? 1 : 0));
  const mean = (L: Float32Array, inside: boolean) => {
    let s = 0, n = 0;
    for (let k = 0; k < L.length; k++) {
      if ((Math.hypot((k % cols) - 20, Math.floor(k / cols) - 15) < 6) !== inside) continue;
      s += L[k];
      n++;
    }
    return s / n;
  };

  it("makes a sure subject the ink: a light one on a dark ground is turned round", () => {
    const g = printGrid(field, cols, rows, { contrast: 1, light: 0, invert: false }, disc(0.9), 0.75, 1);
    expect(mean(g.L, true)).toBeLessThan(mean(g.L, false));
    expect(mean(g.L, true)).toBeLessThan(g.split);
  });

  it("leaves the tones be with no subject, Invert turning them round", () => {
    const plain = printGrid(field, cols, rows, { contrast: 1, light: 0, invert: false }, null, 0.75, 1);
    expect(mean(plain.L, true)).toBeGreaterThan(mean(plain.L, false));
    const inverted = printGrid(field, cols, rows, { contrast: 1, light: 0, invert: true }, null, 0.75, 1);
    expect(mean(inverted.L, true)).toBeLessThan(mean(inverted.L, false));
  });

  it("gives each cell the rate its tone changes at per pixel, never zero", () => {
    const g = printGrid(field, cols, rows, { contrast: 1, light: 0, invert: false }, null, 0.75, 1);
    expect(Math.min(...g.rate)).toBeCloseTo(0.002, 6);
    expect(Math.max(...g.rate)).toBeGreaterThan(0.05);
  });

  it("moves the split by Light past the cut it finds, so Light lightens the print", () => {
    const g = printGrid(field, cols, rows, { contrast: 1, light: 0.1, invert: false }, null, 0.75, 1);
    expect(g.split).toBeCloseTo(inkSplit(g.L) - 0.1, 6);
  });
});
