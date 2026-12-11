import { describe, expect, it } from "vitest";
import { comps, edt, frontOf } from "./depthscan";

// Depth scan's grid tools: the exact distance transform, the connected parts, and the front's signed distance.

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
