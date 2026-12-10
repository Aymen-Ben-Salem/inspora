import { describe, expect, it } from "vitest";
import { DOT, dotRadius, type Screen, type ScreenPlan, screenDots } from "./screens";

// The print screens' geometry on the CPU: the dots the SVG export (ticket 15) is to draw, on the lattice drawScreens
// draws (its pixels are in the effects' stored results, effects/print.test.ts).

/** A round dot's share of its cell, counted on a fine grid of points: the disc clipped to its cell, worked out apart. */
function inkOf(r: number): number {
  const n = 1000;
  let inside = 0;
  for (let j = 0; j < n; j++)
    for (let i = 0; i < n; i++) {
      const x = (i + 0.5) / n - 0.5, y = (j + 0.5) / n - 0.5;
      if (x * x + y * y <= r * r) inside++;
    }
  return inside / (n * n);
}

const flat = (ink: number) => new Float32Array(10 * 6).fill(ink);
const screenOf = (cov: Float32Array, angle = 0, offset: readonly [number, number] = [0, 0]): Screen => ({ cov, angle, offset, ink: [0, 0, 0] });
/** A plan on a 10 x 6 grid over a 100 x 60 picture, a cell of 10 px. */
const planOf = (screen: Screen, extra: Partial<ScreenPlan> = {}): ScreenPlan => ({ cols: 10, rows: 6, cell: 10, shape: "round", paper: [255, 255, 255], blend: "multiply", screens: [screen], ...extra });
const FULL = { width: 100, height: 60 };

describe("a round dot's size", () => {
  it("inks the share of its cell it is asked for, so 50% grey is half ink", () => {
    for (const ink of [0.1, 0.25, 0.5, 0.75, 0.9]) expect(Math.abs(inkOf(dotRadius(ink)) - ink)).toBeLessThan(0.006);
  });

  it("grows from no dot to one that fills its cell", () => {
    expect(DOT).toHaveLength(257);
    expect(dotRadius(0)).toBe(0);
    expect(dotRadius(1)).toBeCloseTo(Math.SQRT1_2, 3);
    for (let i = 1; i < DOT.length; i++) expect(DOT[i]).toBeGreaterThanOrEqual(DOT[i - 1]);
  });
});

describe("screenDots", () => {
  it("lays a dot in the middle of every lattice cell over the picture and one cell past it, each as large as its ink", () => {
    const screen = screenOf(flat(0.5)), dots = screenDots(planOf(screen), screen, FULL);
    const want: string[] = [];
    for (let j = -1; j <= 6; j++) for (let i = -1; i <= 10; i++) want.push(`${(i + 0.5) * 10},${(j + 0.5) * 10}`);
    expect(dots.map((d) => `${d.x},${d.y}`).sort()).toEqual(want.sort());
    for (const d of dots) expect(d.r).toBeCloseTo(dotRadius(0.5) * 10, 9);
  });

  it("turns its lattice with the screen and moves it off register, leaving no part of the picture without dots", () => {
    const screen = screenOf(flat(0.5), 30, [3, -2]), dots = screenDots(planOf(screen), screen, FULL);
    const a = (30 * Math.PI) / 180, ca = Math.cos(a), sa = Math.sin(a);
    for (const d of dots) {
      const x = d.x - 3, y = d.y + 2, u = (x * ca + y * sa) / 10 - 0.5, v = (-x * sa + y * ca) / 10 - 0.5;
      expect(Math.abs(u - Math.round(u))).toBeLessThan(1e-9);
      expect(Math.abs(v - Math.round(v))).toBeLessThan(1e-9);
    }
    for (let y = 0; y <= 60; y += 2)
      for (let x = 0; x <= 100; x += 2) expect(Math.min(...dots.map((d) => Math.hypot(d.x - x, d.y - y)))).toBeLessThanOrEqual(10 * Math.SQRT1_2 + 1e-9);
  });

  it("leaves out a place that needs under 2% ink", () => {
    const cov = flat(0);
    for (let row = 0; row < 6; row++) for (let col = 5; col < 10; col++) cov[row * 10 + col] = 1;
    const screen = screenOf(cov), dots = screenDots(planOf(screen), screen, FULL);
    expect(dots).toHaveLength(6 * 8);
    for (const d of dots) expect(d.x).toBeGreaterThanOrEqual(55);
  });

  it("sizes a square dot by its side, so its share of the cell is its ink", () => {
    const screen = screenOf(flat(0.25)), dots = screenDots(planOf(screen, { shape: "square" }), screen, FULL);
    expect(dots.length).toBeGreaterThan(0);
    for (const d of dots) expect((2 * d.r) ** 2 / 100).toBeCloseTo(0.25, 9);
  });

  it("gives each dot its cell's colour where the plan's dots take the picture's", () => {
    const colours = new Uint8Array(10 * 6 * 4);
    for (let k = 0; k < 60; k++) colours.set(k % 10 < 5 ? [200, 0, 0, 255] : [0, 0, 200, 255], k * 4);
    const screen = screenOf(flat(0.5)), dots = screenDots(planOf(screen, { colours }), screen, FULL);
    for (const d of dots) expect(d.colour).toEqual(d.x < 50 ? [200, 0, 0] : [0, 0, 200]);
  });
});
