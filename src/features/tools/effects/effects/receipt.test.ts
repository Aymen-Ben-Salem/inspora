import { describe, expect, it } from "vitest";
import { rollOf, rollStream, ticketOf, windowFor } from "./receipt";

describe("rollOf", () => {
  it("lays a thermal roll down the frame, its picture over half its length", () => {
    const r = rollOf(1600, 900, false, 1, true);
    expect(r.sw).toBeCloseTo(810);
    expect(r.x0).toBeCloseTo(395);
    expect(r.y0).toBeCloseTo(40.5);
    expect(r.sh).toBeCloseTo(819);
    expect(r.side).toBe(0);
    expect(r.ph).toBeGreaterThan(r.sh / 2);
    expect(r.hh + r.ph + r.hf).toBeLessThanOrEqual(r.sh + 1e-9);
  });

  it("gives the picture the type's room when there is no text", () => {
    const withText = rollOf(1600, 900, false, 1, true), bare = rollOf(1600, 900, false, 1, false);
    expect(bare.ph).toBeGreaterThan(withText.ph);
    expect(bare.hh).toBeCloseTo(bare.pad * 1.6);
  });

  it("runs a dot-matrix sheet off both ends of the frame, wider, with tractor margins", () => {
    const r = rollOf(1600, 900, true, 1, true);
    expect(r.sw).toBeCloseTo(1134);
    expect(r.side).toBeCloseTo(1134 * 0.085);
    expect(r.y0).toBe(-2);
    expect(r.sh).toBe(904);
  });

  it("narrows with Width, never past the frame", () => {
    expect(rollOf(1600, 900, false, 0.3, true).sw).toBeCloseTo(900 * 0.48);
    expect(rollOf(500, 900, false, 1, true).sw).toBeCloseTo(470);
  });
});

describe("windowFor", () => {
  const roll = rollOf(1600, 900, false, 1, true), shape = roll.pw / roll.ph;

  it("crops the frame to the picture's shape on the roll", () => {
    const w = windowFor(roll, 1600, 900, { cx: 0.5, cy: 0.5, conf: 0 });
    expect((w.w * 1600) / (w.h * 900)).toBeCloseTo(shape);
    expect(w.x + w.w / 2).toBeCloseTo(0.5);
  });

  it("moves the window to the subject as far as the estimate is sure of it, never off the frame", () => {
    const wide = rollOf(3200, 900, false, 1, true); // a window 0.375 of the frame across
    const sure = windowFor(wide, 3200, 900, { cx: 0.2, cy: 0.5, conf: 1 }), unsure = windowFor(wide, 3200, 900, { cx: 0.2, cy: 0.5, conf: 0.5 });
    expect(sure.x + sure.w / 2).toBeCloseTo(0.2);
    expect(unsure.x + unsure.w / 2).toBeCloseTo(0.35);
    expect(windowFor(wide, 3200, 900, { cx: 0, cy: 0.5, conf: 1 }).x).toBe(0);
  });

  it("slides up and down instead on a frame taller than the picture", () => {
    const w = windowFor(rollOf(400, 1600, false, 1, true), 400, 1600, { cx: 0.5, cy: 0.9, conf: 1 });
    expect(w.w).toBe(1);
    expect(w.y + w.h).toBeCloseTo(1);
  });
});

describe("rollStream", () => {
  const roll = rollOf(1600, 900, false, 1, true), cols = 200, rows = 260;
  const subjectInMiddle = Float32Array.from({ length: 50 }, (_, i) => (i >= 12 && i < 38 ? 1 : 0));

  it("draws the same roll for the same seed", () => {
    const a = rollStream(7, roll, cols, rows, 0.3, 0.35, subjectInMiddle), b = rollStream(7, roll, cols, rows, 0.3, 0.35, subjectInMiddle);
    expect(a).toEqual(b);
    expect(rollStream(8, roll, cols, rows, 0.3, 0.35, subjectInMiddle).top).not.toEqual(a.top);
  });

  it("kills dot columns only in the picture's ground, off the subject", () => {
    for (let seed = 1; seed <= 40; seed++) {
      const { dead } = rollStream(seed, roll, cols, rows, 0.3, 0.35, subjectInMiddle);
      dead.forEach((d, i) => d && expect(i < cols * 0.24 || i >= cols * 0.76, `seed ${seed}, column ${i}`).toBe(true));
    }
  });

  it("bands the rows by Banding, and not at all at 0", () => {
    const { band } = rollStream(3, roll, cols, rows, 0.3, 1, subjectInMiddle);
    expect(Math.min(...band)).toBeGreaterThanOrEqual(1 - 0.34);
    expect(Math.max(...band)).toBeLessThanOrEqual(1);
    expect(new Set(rollStream(3, roll, cols, rows, 0.3, 0, subjectInMiddle).band)).toEqual(new Set([1]));
  });

  it("prints a barcode of thin and thick bars on a thermal roll with text, none without", () => {
    const { barcode } = rollStream(5, roll, cols, rows, 0.3, 0.35, subjectInMiddle);
    expect(barcode.reduce((a, b) => a + b, 0)).toBeGreaterThanOrEqual(150);
    expect(barcode.every((w) => w >= 1 && w <= 4)).toBe(true);
    expect(rollStream(5, rollOf(1600, 900, false, 1, false), cols, rows, 0.3, 0.35, subjectInMiddle).barcode).toEqual([]);
  });

  it("strikes a dot matrix in passes of nine rows, each a little off", () => {
    const matrix = rollOf(1600, 900, true, 1, true), s = rollStream(5, matrix, 138, 120, 0.3, 0.35, subjectInMiddle), pitch = matrix.pw / 138;
    expect(s.passes.length).toBe(Math.ceil(120 / 9) * 4);
    for (let q = 0; q < s.passes.length; q += 4) {
      expect(Math.abs(s.passes[q])).toBeLessThanOrEqual(pitch * 0.175);
      expect([0, Math.fround(pitch * 0.08)]).toContain(s.passes[q + 1]);
      expect(s.passes[q + 2]).toBeGreaterThan(0.5);
      expect(s.passes[q + 2]).toBeLessThanOrEqual(0.85);
    }
  });

  it("tears both ends with a tooth's noise a point", () => {
    const { top, bottom } = rollStream(5, roll, cols, rows, 0.3, 0.35, subjectInMiddle);
    expect(top.length).toBe(bottom.length);
    expect(top.length).toBeGreaterThanOrEqual(47);
    for (const v of [...top, ...bottom]) expect(v >= 0 && v < 1).toBe(true);
  });
});

describe("ticketOf", () => {
  it("dates and numbers each seed's receipt, the same each time", () => {
    const t = ticketOf(12);
    expect(t).toEqual(ticketOf(12));
    expect(t.date).toMatch(/^\d\d\/\d\d\/2026$/);
    expect(t.time).toMatch(/^\d\d:\d\d$/);
    expect(t.no).toBeGreaterThanOrEqual(1000);
    expect(t.no).toBeLessThan(10000);
    expect(new Set(Array.from({ length: 20 }, (_, i) => ticketOf(i).date)).size).toBeGreaterThan(10);
  });
});
