import { describe, expect, it } from "vitest";
import { estimateSubject, SUBJECT_ROWS, subjectGrid, subjectIn } from "./subject";

// The subject estimate on small pictures made here, cell by cell, so where the subject is is known.

type Rgb = readonly [number, number, number];
/** A grid of RGBA bytes, rows top first, each cell the colour `at` gives its centre (fractions of the frame). */
function picture(cols: number, rows: number, at: (x: number, y: number) => Rgb): Uint8Array {
  const out = new Uint8Array(cols * rows * 4);
  for (let j = 0; j < rows; j++) {
    for (let i = 0; i < cols; i++) {
      const c = at((i + 0.5) / cols, (j + 0.5) / rows), o = (j * cols + i) * 4;
      out.set([c[0], c[1], c[2], 255], o);
    }
  }
  return out;
}

const COLS = 81, ROWS = SUBJECT_ROWS; // a 3:2 frame
const ASPECT = COLS / ROWS;
const inDisc = (x: number, y: number, cx: number, cy: number, r: number) => Math.hypot((x - cx) * ASPECT, y - cy) < r;
const GROUND: Rgb = [214, 208, 196], RED: Rgb = [190, 40, 36];

describe("the subject estimate", () => {
  it("finds a disc on a plain ground: its centre, its extent and that it is sure", () => {
    const s = estimateSubject(picture(COLS, ROWS, (x, y) => (inDisc(x, y, 0.3, 0.6, 0.2) ? RED : GROUND)), COLS, ROWS);
    expect(s.cx).toBeCloseTo(0.3, 1);
    expect(s.cy).toBeCloseTo(0.6, 1);
    // the disc spans 0.2 of the height either side of its centre, and 0.2 / 1.5 of the width
    expect(s.y0).toBeGreaterThan(0.38);
    expect(s.y1).toBeLessThan(0.82);
    expect(s.x0).toBeGreaterThan(0.3 - 0.2 / ASPECT - 0.03);
    expect(s.x1).toBeLessThan(0.3 + 0.2 / ASPECT + 0.03);
    expect(s.area).toBeGreaterThan(0.05);
    expect(s.area).toBeLessThan(0.15);
    expect(s.conf).toBeGreaterThan(0.6);
    expect(s.mask).toHaveLength(COLS * ROWS);
  });

  it("models a gradient ground as ground, so the subject still stands out from it", () => {
    const s = estimateSubject(
      picture(COLS, ROWS, (x, y) => (inDisc(x, y, 0.65, 0.4, 0.18) ? RED : [120 + 110 * y, 140 + 90 * y, 200 - 40 * x])),
      COLS,
      ROWS,
    );
    expect(s.cx).toBeCloseTo(0.65, 1);
    expect(s.cy).toBeCloseTo(0.4, 1);
    expect(s.conf).toBeGreaterThan(0.5);
  });

  it("finds a subject that rises from the frame's bottom edge", () => {
    const s = estimateSubject(picture(COLS, ROWS, (x, y) => (Math.abs(x - 0.5) < 0.12 && y > 0.45 ? [40, 60, 120] : GROUND)), COLS, ROWS);
    expect(s.cx).toBeCloseTo(0.5, 1);
    expect(s.y0).toBeGreaterThan(0.4);
    expect(s.y1).toBeGreaterThan(0.9);
    expect(s.conf).toBeGreaterThan(0.5);
  });

  it("is unsure of a busy picture and of a plain one, and then names the middle", () => {
    let seed = 1;
    const noise = () => ((seed = (seed * 1103515245 + 12345) >>> 0) / 4294967296) * 255;
    const busy = estimateSubject(picture(COLS, ROWS, () => [noise(), noise(), noise()]), COLS, ROWS);
    expect(busy.conf).toBeLessThan(0.2);
    const plain = estimateSubject(picture(COLS, ROWS, () => GROUND), COLS, ROWS);
    expect(plain.conf).toBe(0);
    expect([plain.cx, plain.cy]).toEqual([0.5, 0.5]);
  });

  it("drops specks much smaller than the subject and fills the subject's holes", () => {
    const grid = picture(COLS, ROWS, (x, y) => {
      if (inDisc(x, y, 0.85, 0.15, 0.03)) return RED; // a speck far from the subject
      if (inDisc(x, y, 0.4, 0.5, 0.05)) return GROUND; // a hole in it
      return inDisc(x, y, 0.4, 0.5, 0.25) ? RED : GROUND;
    });
    const s = estimateSubject(grid, COLS, ROWS);
    const at = (x: number, y: number) => s.mask[Math.floor(y * ROWS) * COLS + Math.floor(x * COLS)];
    expect(at(0.85, 0.15)).toBeLessThan(0.1);
    expect(at(0.4, 0.5)).toBeGreaterThan(0.9);
    expect(s.cx).toBeCloseTo(0.4, 1);
  });

  it("tells how much of the subject lies in a disc", () => {
    const s = estimateSubject(picture(COLS, ROWS, (x, y) => (inDisc(x, y, 0.3, 0.6, 0.2) ? RED : GROUND)), COLS, ROWS);
    expect(subjectIn(s, 0.3, 0.6, 0.35, ASPECT)).toBeGreaterThan(0.97);
    expect(subjectIn(s, 0.85, 0.2, 0.15, ASPECT)).toBe(0);
    const half = subjectIn(s, 0.3, 0.6, 0.2 / Math.SQRT2, ASPECT);
    expect(half).toBeGreaterThan(0.35);
    expect(half).toBeLessThan(0.65);
  });

  it("reads a grid 54 rows tall with columns for the frame's shape, from 8 to 200", () => {
    expect(subjectGrid({ width: 1500, height: 1000 })).toEqual({ cols: 81, rows: 54 });
    expect(subjectGrid({ width: 100, height: 1000 })).toEqual({ cols: 8, rows: 54 });
    expect(subjectGrid({ width: 9000, height: 1000 })).toEqual({ cols: 200, rows: 54 });
  });
});
