import { describe, expect, it } from "vitest";
import { blockInk, crumbs, gougeRibbons, specks } from "./linocut";

const TONE = { contrast: 1, light: 0, invert: false };

/** A grey picture's grid, RGBA bytes. */
function picture(cols: number, rows: number, grey: (x: number, y: number) => number): Uint8Array {
  const g = new Uint8Array(cols * rows * 4);
  for (let y = 0, k = 0; y < rows; y++) for (let x = 0; x < cols; x++, k++) g.set([grey(x, y), grey(x, y), grey(x, y), 255], k * 4);
  return g;
}
const disc = (r: number) => (x: number, y: number) => ((x + 0.5 - 20) ** 2 + (y + 0.5 - 20) ** 2 < r * r ? 230 : 255); // a pale disc on white

describe("blockInk", () => {
  it("cuts a solid outline round a subject alone on a plain ground", () => {
    const L = blockInk(picture(40, 40, disc(7)), 40, 40, TONE, false, 1), row = Array.from({ length: 8 }, (_, i) => L[20 * 40 + 23 + i]);
    expect(Math.max(...row)).toBeGreaterThan(0.9); // the rim
    expect(L[20 * 40 + 20]).toBeLessThan(0.7); // the middle keeps its tone
    expect(L[2 * 40 + 2]).toBeLessThan(0.05); // the ground is paper
  });

  it("leaves a subject filling the frame to its tones", () => {
    const L = blockInk(picture(40, 40, disc(16)), 40, 40, TONE, false, 1);
    expect(Math.max(...L)).toBeLessThan(0.7);
  });
});

describe("specks", () => {
  it("finds ink islands smaller than the least", () => {
    const M = new Uint8Array(100);
    M[55] = 1;
    for (let y = 0; y < 4; y++) for (let x = 0; x < 4; x++) M[y * 10 + x] = 1;
    const out = specks(M, 10, 10, 4, 1);
    expect(out[55]).toBe(1);
    expect(out[0] + out[33]).toBe(0);
  });

  it("finds pinholes, but never paper touching the frame's edge", () => {
    const M = new Uint8Array(100).fill(1);
    M[55] = 0;
    M[90] = 0;
    const out = specks(M, 10, 10, 4, 0);
    expect(out[55]).toBe(1);
    expect(out[90]).toBe(0);
  });
});

describe("crumbs", () => {
  const W = 60, H = 40;
  const block = (pieces: [x: number, y: number, w: number, h: number, v?: number][]) => {
    const ink = new Uint8Array(W * H * 4);
    for (const [x0, y0, w, h, v = 255] of pieces) for (let y = y0; y < y0 + h; y++) for (let x = x0; x < x0 + w; x++) ink[(y * W + x) * 4] = v;
    return ink;
  };
  const light = () => false;

  it("clears a small crumb in the lights with a pixel round it", () => {
    const out = crumbs(block([[5, 5, 3, 3]]), W, H, 10, 60, 2, light)!;
    expect(out[6 * W + 6]).toBe(255);
    expect(out[4 * W + 4]).toBe(255);
    expect(out[3 * W + 3]).toBe(0);
  });

  it("clears a stubby piece under the most, keeps a long sliver and a large piece", () => {
    const out = crumbs(block([[20, 5, 5, 5], [2, 30, 40, 1], [45, 20, 10, 10]]), W, H, 10, 60, 2, light)!;
    expect(out[7 * W + 22]).toBe(255);
    expect(out[30 * W + 20]).toBe(0);
    expect(out[25 * W + 50]).toBe(0);
  });

  it("keeps what lies where the picture is dark, and faint ink is no crumb", () => {
    expect(crumbs(block([[5, 5, 3, 3]]), W, H, 10, 60, 2, () => true)).toBeNull();
    expect(crumbs(block([[5, 5, 3, 3, 50]]), W, H, 10, 60, 2, light)).toBeNull();
  });
});

describe("gougeRibbons", () => {
  const across = [Array.from({ length: 41 }, (_, i) => [10 + i * 5, 50]).flat()]; // inside the frame, end to end
  const flat = (v: number) => () => v;

  it("runs each gouge to a point at both ends, widest where the picture is lightest", () => {
    const [r, ...rest] = gougeRibbons(across, 220, 100, 10, flat(0), flat(0.5), flat(0));
    expect(rest).toHaveLength(0);
    const [top, bot] = r;
    expect(top[0]).toEqual(bot[0]);
    expect(top.at(-1)).toEqual(bot.at(-1));
    const widest = Math.max(...top.map((p, i) => Math.abs(p[1] - bot[i][1]) / 2));
    expect(widest).toBeCloseTo((0.84 / 0.55) * 10 * 0.5, 5);
    expect(Math.abs(top[1][1] - bot[1][1]) / 2).toBeLessThan(widest * 0.6); // the first point past the tip, still tapering
  });

  it("cuts nothing where the picture is dark or at a sharp edge", () => {
    expect(gougeRibbons(across, 220, 100, 10, flat(1), flat(0.5), flat(0))).toHaveLength(0);
    expect(gougeRibbons(across, 220, 100, 10, flat(0), flat(0.5), flat(1))).toHaveLength(0);
  });

  it("does not taper where a line leaves the frame", () => {
    const off = [Array.from({ length: 41 }, (_, i) => [-5 + i * 5, 50]).flat()];
    const [[top, bot]] = gougeRibbons(off, 100, 100, 10, flat(0), flat(0.5), flat(0));
    expect(Math.abs(top[1][1] - bot[1][1]) / 2).toBeCloseTo((0.84 / 0.55) * 10 * 0.5, 5);
  });
});
