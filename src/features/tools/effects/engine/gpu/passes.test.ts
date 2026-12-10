import { describe, expect, it } from "vitest";
import { boxKernel } from "./passes";

// The GPU blurs' kernel: one box, or the box convolved with itself, so one pass of it is that many box blurs.
describe("the box blur's kernel", () => {
  it("is one flat box for one box", () => {
    expect(Array.from(boxKernel(2, 1))).toEqual([0.2, 0.2, 0.2, 0.2, 0.2]);
  });

  it("is the box convolved with itself for two and three", () => {
    Array.from(boxKernel(1, 2)).forEach((w, i) => expect(w).toBeCloseTo([1, 2, 3, 2, 1][i] / 9, 12));
    Array.from(boxKernel(1, 3)).forEach((w, i) => expect(w).toBeCloseTo([1, 3, 6, 7, 6, 3, 1][i] / 27, 12));
  });

  it("has 2 × boxes × r + 1 weights that sum to 1", () => {
    for (const boxes of [1, 2, 3]) {
      const k = boxKernel(5, boxes);
      expect(k.length).toBe(10 * boxes + 1);
      expect(k.reduce((a, b) => a + b, 0)).toBeCloseTo(1, 12);
    }
  });
});
