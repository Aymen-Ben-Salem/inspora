import { describe, expect, it } from "vitest";
import { flowField, streams } from "./flow";

describe("flowField", () => {
  it("runs along the contours of a slope", () => {
    const cols = 24, rows = 16, T = new Float32Array(cols * rows);
    for (let y = 0; y < rows; y++) for (let x = 0; x < cols; x++) T[y * cols + x] = x / (cols - 1); // lighter to the right
    const D = flowField(T, cols, rows, 2), k = (rows >> 1) * cols + (cols >> 1);
    expect(Math.abs(D[k * 2 + 1])).toBeGreaterThan(0.99); // down the frame, across the slope
  });

  it("runs level where the picture is calm", () => {
    const cols = 24, rows = 16, D = flowField(new Float32Array(cols * rows).fill(0.5), cols, rows, 2), k = (rows >> 1) * cols + (cols >> 1);
    expect(Math.abs(D[k * 2])).toBeGreaterThan(0.99);
  });

  it("runs at a given angle where the picture is calm, and still along the contours of a slope", () => {
    const cols = 24, rows = 16, k = (rows >> 1) * cols + (cols >> 1), a = Math.PI / 6;
    const calm = flowField(new Float32Array(cols * rows).fill(0.5), cols, rows, 2, 0.12, a);
    expect(Math.abs(calm[k * 2] * Math.cos(a) + calm[k * 2 + 1] * Math.sin(a))).toBeGreaterThan(0.99);
    const T = new Float32Array(cols * rows);
    for (let y = 0; y < rows; y++) for (let x = 0; x < cols; x++) T[y * cols + x] = x / (cols - 1);
    expect(Math.abs(flowField(T, cols, rows, 2, 0.12, a)[k * 2 + 1])).toBeGreaterThan(0.99);
  });
});

describe("streams", () => {
  it("lays lines along the field a spacing apart, covering the frame", () => {
    const gc = 20, gr = 10, D = new Float32Array(gc * gr * 2);
    for (let k = 0; k < gc * gr; k++) D[k * 2] = 1; // level everywhere
    const lines = streams(D, gc, gr, 200, 100, () => 10, 10, 0.62);
    const heights = lines.map((p) => {
      const ys = p.filter((_, i) => i % 2 === 1);
      expect(Math.max(...ys) - Math.min(...ys)).toBeLessThan(0.5); // straight along the field
      const xs = p.filter((_, i) => i % 2 === 0);
      expect(Math.min(...xs)).toBeLessThan(5); // edge to edge
      expect(Math.max(...xs)).toBeGreaterThan(195);
      return ys[0];
    });
    heights.sort((a, b) => a - b);
    expect(heights.length).toBeGreaterThanOrEqual(10);
    expect(heights.length).toBeLessThanOrEqual(12);
    for (let i = 1; i < heights.length; i++) expect(heights[i] - heights[i - 1]).toBeGreaterThan(6.1); // never nearer than test × spacing
  });

  it("stops a line before it runs into another", () => {
    const gc = 20, gr = 20, D = new Float32Array(gc * gr * 2);
    for (let j = 0; j < gr; j++)
      for (let i = 0; i < gc; i++) { // round a centre: the lines close on themselves or meet their neighbours
        const x = i + 0.5 - gc / 2, y = j + 0.5 - gr / 2, m = Math.hypot(x, y) || 1, k = j * gc + i;
        D[k * 2] = -y / m;
        D[k * 2 + 1] = x / m;
      }
    const lines = streams(D, gc, gr, 200, 200, () => 12, 12, 0.62), all: [number, number, number][] = [];
    lines.forEach((p, id) => { for (let i = 0; i < p.length; i += 2) all.push([p[i], p[i + 1], id]); });
    let nearest = Infinity;
    for (let a = 0; a < all.length; a++)
      for (let b = a + 1; b < all.length; b++) if (all[a][2] !== all[b][2]) nearest = Math.min(nearest, Math.hypot(all[a][0] - all[b][0], all[a][1] - all[b][1]));
    expect(lines.length).toBeGreaterThan(4);
    expect(nearest).toBeGreaterThan(0.62 * 12 - 0.01);
  });
});
