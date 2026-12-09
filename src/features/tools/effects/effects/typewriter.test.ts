import { describe, expect, it } from "vitest";
import { cellsOf, MARKS, sheetOf, typedMarks, VARIANTS } from "./typewriter";

/** Darkness per cell (0 paper .. 1 black) for a grid of cols × rows. */
function darkness(cols: number, rows: number, at: (x: number, y: number) => number): Float32Array {
  const V = new Float32Array(cols * rows);
  for (let y = 0; y < rows; y++) for (let x = 0; x < cols; x++) V[y * cols + x] = at(x, y);
  return V;
}

describe("sheetOf", () => {
  it("lays the sheet out in rows, with columns 0.8 of a row apart, centred across the frame", () => {
    const s = sheetOf(1600, 900, 90);
    expect(s.ph).toBe(10);
    expect(s.pc).toBeCloseTo(8);
    expect(s.cols).toBe(201);
    expect(s.ox - s.pc / 2 + (s.cols * s.pc) / 2).toBeCloseTo(800);
    expect(s.sc).toBe(200);
  });
});

describe("typedMarks", () => {
  // a frame with a mid-grey ground at its edge, a pale patch and a run of shadows from mid to black
  const cols = 40, rows = 30;
  const V = darkness(cols, rows, (x, y) => {
    if (x < 4 || x >= 36 || y < 4 || y >= 26) return 0.3; // the ground round the edge
    if (x < 14) return 0.05; // a pale patch
    if (x >= 20) return 0.45 + ((x - 20) / 15) * 0.55; // shadows deepening to the right
    return 0.3;
  });

  it("types the ground as the field, lighter tones lighter and the shadows up the ladder", () => {
    const M = typedMarks(V, cols, rows, 8, 0.35);
    expect(M[1 * cols + 1]).toBe(1); // the ground: the field mark
    expect(M[15 * cols + 8]).toBe(0); // the pale patch: the light mark
    const run = Array.from({ length: 16 }, (_, i) => M[15 * cols + 20 + i]);
    for (let i = 1; i < run.length; i++) expect(run[i]).toBeGreaterThanOrEqual(run[i - 1]);
    expect(run[0]).toBeGreaterThanOrEqual(2);
    expect(run[15]).toBe(MARKS.length - 1);
  });

  it("types fewer dark marks when Marks is lower, spread up the whole ladder", () => {
    const three = new Set(typedMarks(V, cols, rows, 3, 0.35));
    expect([...three].sort()).toEqual([0, 1, 5]);
    const six = [...new Set(typedMarks(V, cols, rows, 6, 0.35))].filter((m) => m > 1).sort();
    expect(six).toEqual([2, 4, 5, 7]);
  });

  it("flattens a stray cell into its patch, but keeps a feature three marks off it", () => {
    const flat = darkness(20, 20, () => 0.3);
    flat[10 * 20 + 5] = 0.42; // a stray: one mark off the field
    flat[10 * 20 + 14] = flat[10 * 20 + 15] = 1; // an eye: two cells of the darkest mark
    flat[4 * 20 + 10] = 1; // a lone dark cell
    const M = typedMarks(flat, 20, 20, 8, 0.35);
    expect(M[10 * 20 + 5]).toBe(1);
    expect(M[10 * 20 + 14]).toBe(MARKS.length - 1);
    expect(M[10 * 20 + 15]).toBe(MARKS.length - 1);
    expect(M[4 * 20 + 10]).toBe(1);
  });
});

describe("cellsOf", () => {
  const sheet = sheetOf(800, 450, 45), sprite = { width: Math.ceil(sheet.pc * 1.5) + 4, height: Math.ceil(sheet.ph * 1.6) + 4 };
  const marks = new Uint8Array(sheet.sc * sheet.rows).map((_, i) => i % MARKS.length);

  it("places each mark on whole pixels, a touch off its cell's centre", () => {
    const C = cellsOf(marks, sheet, 800, sprite, 7, 1, false);
    expect(C.length).toBe(sheet.cols * sheet.rows * 4);
    for (let j = 0; j < sheet.rows; j++)
      for (let i = 0; i < sheet.cols; i++) {
        const k = (j * sheet.cols + i) * 4, cx = sheet.ox + i * sheet.pc, cy = (j + 0.5) * sheet.ph;
        expect(Number.isInteger(C[k]) && Number.isInteger(C[k + 1])).toBe(true);
        expect(Math.abs(C[k] - (cx - sprite.width / 2))).toBeLessThanOrEqual(0.085 * sheet.pc + 0.5);
        expect(Math.abs(C[k + 1] - (cy - sprite.height / 2))).toBeLessThanOrEqual(0.025 * sheet.ph + 0.5);
        expect(C[k + 3]).toBeGreaterThan(0.6);
        expect(C[k + 3]).toBeLessThanOrEqual(1);
      }
  });

  it("types each cell's own mark, in one of its variants", () => {
    const C = cellsOf(marks, sheet, 800, sprite, 7, 0.6, false);
    for (let j = 0; j < sheet.rows; j++)
      for (let i = 0; i < sheet.cols; i++) {
        const s = C[(j * sheet.cols + i) * 4 + 2], col = Math.min(sheet.sc - 1, Math.max(0, Math.floor(((sheet.ox + i * sheet.pc) / 800) * sheet.sc)));
        expect(Math.floor(s / VARIANTS)).toBe(marks[j * sheet.sc + col]);
      }
  });

  it("types the field and the light mark in the second ink on a two-colour ribbon, the rest in the first", () => {
    const C = cellsOf(marks, sheet, 800, sprite, 7, 0.6, true);
    for (let k = 0; k < C.length; k += 4) {
      const s = C[k + 2], mark = Math.floor((s % 64) / VARIANTS);
      expect(s >= 64).toBe(mark <= 1);
    }
  });

  it("strikes evenly with Strike at 0: marks centred, every cell at nearly full ink", () => {
    const C = cellsOf(marks, sheet, 800, sprite, 7, 0, false);
    const lefts = new Set<number>();
    for (let i = 0; i < sheet.cols; i++) lefts.add(C[i * 4] - Math.round(sheet.ox + i * sheet.pc - sprite.width / 2));
    expect([...lefts]).toEqual([0]);
    for (let k = 3; k < C.length; k += 4) expect(C[k]).toBeGreaterThanOrEqual(0.96);
  });
});
