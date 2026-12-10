import { describe, expect, it } from "vitest";
import type { Subject } from "../engine/helpers/subject";
import { cornerFor, denominationOf, postmarkOf, stampOf, strikeInk, windowFor } from "./stamp";

describe("stampOf", () => {
  it("lays the stamp in the frame with a margin round the picture and room for the value under it", () => {
    const s = stampOf(1600, 900, 0.4, 0.5, "price");
    expect(s.m).toBe(900);
    expect(s.sw).toBeCloseTo(1438);
    expect(s.sh).toBeCloseTo(738);
    expect(s.mg).toBeCloseTo(44.1);
    expect(s.iw).toBeCloseTo(1438 - 88.2);
    expect(s.ih).toBeCloseTo(738 - 88.2 - 31.5);
    expect(s.R).toBeCloseTo(117);
  });

  it("gives the picture the value's room when there is none", () => {
    expect(stampOf(1600, 900, 0.4, 0.5, "none").ih).toBeCloseTo(738 - 88.2);
  });

  it("spaces the holes to fit each edge whole, a hole at each corner, larger with Perforation", () => {
    const s = stampOf(1600, 900, 0.4, 0.5, "price");
    expect(s.hole).toBeCloseTo(10.8);
    expect(s.across).toBe(49);
    expect(s.down).toBe(25);
    expect(s.stepAcross * s.across).toBeCloseTo(s.sw);
    expect(s.stepDown * s.down).toBeCloseTo(s.sh);
    const fine = stampOf(1600, 900, 0.4, 0, "price"), coarse = stampOf(1600, 900, 0.4, 1, "price");
    expect(fine.hole).toBeLessThan(coarse.hole);
    expect(fine.across).toBeGreaterThan(coarse.across);
    expect(stampOf(40, 40, 0.4, 1, "price").across).toBeGreaterThanOrEqual(2);
  });

  it("widens the margin with Margin, never past the stamp", () => {
    expect(stampOf(1600, 900, 1, 0.5, "price").mg).toBeGreaterThan(stampOf(1600, 900, 0, 0.5, "price").mg);
    expect(stampOf(1600, 900, 1, 0.5, "price").iw).toBeGreaterThan(0);
  });
});

describe("windowFor", () => {
  it("crops the middle of the frame to the picture's shape on the stamp", () => {
    const s = stampOf(1600, 900, 0.4, 0.5, "price"), w = windowFor(s, 1600, 900), a = s.iw / s.ih;
    expect(w.x).toBe(0);
    expect(w.w).toBe(1);
    expect(w.h).toBeCloseTo(1600 / 900 / a);
    expect(w.y).toBeCloseTo((1 - w.h) / 2);
  });

  it("crops the sides instead on a frame wider than the picture", () => {
    const s = stampOf(900, 1600, 0.4, 0.5, "none"), w = windowFor(s, 900, 1600);
    if (s.iw / s.ih < 900 / 1600) {
      expect(w.y).toBe(0);
      expect(w.x).toBeCloseTo((1 - w.w) / 2);
    } else {
      expect(w.x).toBe(0);
      expect(w.y).toBeCloseTo((1 - w.h) / 2);
    }
  });
});

// A subject grid of 96 × 54 cells and its colours, cell by cell.
const COLS = 96, ROWS = 54, W = 1600, H = 900;
function subject(conf: number, at: (x: number, y: number) => number): Subject {
  const mask = new Float32Array(COLS * ROWS);
  for (let j = 0; j < ROWS; j++) for (let i = 0; i < COLS; i++) mask[j * COLS + i] = at((i + 0.5) / COLS, (j + 0.5) / ROWS);
  return { cx: 0.5, cy: 0.5, x0: 0, x1: 1, y0: 0, y1: 1, area: 0.2, conf, mask, cols: COLS, rows: ROWS };
}
function colours(light: (x: number, y: number) => number): Uint8Array {
  const out = new Uint8Array(COLS * ROWS * 4);
  for (let j = 0; j < ROWS; j++) {
    for (let i = 0; i < COLS; i++) {
      const v = Math.round(light((i + 0.5) / COLS, (j + 0.5) / ROWS) * 255);
      out.set([v, v, v, 255], (j * COLS + i) * 4);
    }
  }
  return out;
}

describe("cornerFor", () => {
  const s = stampOf(W, H, 0.4, 0.5, "price"), part = windowFor(s, W, H);

  it("strikes the top right when nothing tells the corners apart", () => {
    const c = cornerFor(s, W, H, part, subject(0, () => 0), colours(() => 0.6), 0.15);
    expect([c.sx, c.sy]).toEqual([1, -1]);
    expect(c.light).toBeCloseTo(0.6, 2);
  });

  it("keeps off the subject: a face at the top right sends it to the top left", () => {
    const c = cornerFor(s, W, H, part, subject(1, (x, y) => (x > 0.6 && y < 0.5 ? 1 : 0)), colours(() => 0.6), 0.15);
    expect([c.sx, c.sy]).toEqual([-1, -1]);
  });

  it("goes where its ink shows: dark ink leaves a dark top for a light bottom", () => {
    const c = cornerFor(s, W, H, part, subject(0, () => 0), colours((_, y) => (y < 0.5 ? 0.1 : 0.9)), 0.15);
    expect(c.sy).toBe(1);
    expect(c.light).toBeGreaterThan(0.8);
  });
});

describe("strikeInk", () => {
  it("strikes a dark ink pale on a dark picture, so the mark still reads", () => {
    const ink = strikeInk([35, 48, 94], 0.05);
    expect(ink[0]).toBeGreaterThan(180);
    expect(ink.every((v) => Number.isInteger(v))).toBe(true);
  });

  it("leaves the ink as chosen on a light picture, or when the ink is light", () => {
    expect(strikeInk([35, 48, 94], 0.6)).toEqual([35, 48, 94]);
    expect(strikeInk([230, 120, 60], 0.05)).toEqual([230, 120, 60]);
  });
});

describe("our words", () => {
  it("dates each seed's postmark, the same each time", () => {
    const a = postmarkOf(7), b = postmarkOf(7);
    expect(a).toEqual(b);
    expect(a.date).toMatch(/^(0[1-9]|1\d|2[0-8]) (JAN|FEB|MAR|APR|MAY|JUN|JUL|AUG|SEP|OCT|NOV|DEC) 26$/);
    expect(new Set(Array.from({ length: 12 }, (_, i) => postmarkOf(i).date)).size).toBeGreaterThan(6);
  });

  it("values each seed's stamp from a set of our own denominations", () => {
    expect(denominationOf(3)).toBe(denominationOf(3));
    expect(new Set(Array.from({ length: 24 }, (_, i) => denominationOf(i))).size).toBeGreaterThan(4);
    for (let i = 0; i < 24; i++) expect(denominationOf(i)).toMatch(/^\d+(\.\d\d)?$/);
  });
});
