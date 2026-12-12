import { describe, expect, it } from "vitest";
import { comps, edt, frontOf, signedTo } from "./depthscan";

// Depth scan's grid tools: the exact distance transforms, the connected parts, and the front's signed distance.

describe("edt", () => {
  it("measures the exact distance to the nearest empty cell", () => {
    const cols = 9, rows = 7, m = new Float32Array(cols * rows).fill(1);
    m[3 * cols + 4] = 0;
    const d = edt(m, cols, rows);
    expect(d[3 * cols + 4]).toBe(0);
    expect(d[3 * cols + 7]).toBeCloseTo(3, 5);
    expect(d[0]).toBeCloseTo(Math.hypot(4, 3), 5);
  });
});

describe("signedTo", () => {
  it("gives each cell the exact distance to the other kind, signed, and levels it past the most asked for", () => {
    const cols = 23, rows = 17, n = cols * rows, M = new Uint8Array(n);
    for (let k = 0; k < n; k++) M[k] = ((k % cols) - 9) ** 2 + (((k / cols) | 0) - 7) ** 2 < 20 || k % 37 === 0 ? 1 : 0; // a disc and some specks
    const most = 6, got = signedTo(M, cols, rows, most, 2);
    const inside = edt(M, cols, rows), outside = edt(Float32Array.from(M, (v) => 1 - v), cols, rows);
    for (let k = 0; k < n; k++) {
      const exact = Math.min(most, M[k] ? inside[k] : outside[k]);
      expect(got[k]).toBeCloseTo((M[k] ? 1 : -1) * (exact - 0.5) * 2, 5);
    }
  });

  it("is level everywhere when the cells are all of one kind", () => {
    expect(Array.from(signedTo(new Uint8Array(12).fill(1), 4, 3, 5, 1))).toEqual(new Array(12).fill(4.5));
  });
});

describe("comps", () => {
  it("finds the 4-connected parts and their sizes", () => {
    const cols = 5, cells = Uint8Array.from([1, 1, 0, 0, 1, 0, 0, 0, 1, 1, 1, 0, 0, 0, 0]);
    const { id, size } = comps(cells, 1, cols, 3);
    expect(size).toEqual([2, 3, 1]);
    expect(id[0]).toBe(id[1]);
    expect(id[4]).toBe(id[8]);
    expect(id[2]).toBe(-1);
  });
});

describe("frontOf", () => {
  it("puts the front where the depth crosses the position, positive behind it", () => {
    const cols = 40, rows = 20, D = new Float32Array(cols * rows);
    for (let j = 0; j < rows; j++) for (let i = 0; i < cols; i++) D[j * cols + i] = (i + 0.5) / cols; // nearer to the right
    const { SD, c2, r2 } = frontOf(D, cols, rows, 0.5, 400, 200), mid = (r2 >> 1) * c2;
    expect(SD[mid + 2]).toBeGreaterThan(0); // the far side, already passed
    expect(SD[mid + c2 - 3]).toBeLessThan(0);
    expect(Math.abs(SD[mid + (c2 >> 1)])).toBeLessThan(10);
  });
});
