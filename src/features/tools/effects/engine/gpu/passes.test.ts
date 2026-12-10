import { describe, expect, it } from "vitest";
import type { Surface } from "./gpu";
import { boxKernel, type Source, windowOf } from "./passes";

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

describe("windowOf", () => {
  const source: Source = { surface: {} as Surface, rect: { x: 0.1, y: 0.2, w: 0.5, h: 0.4 }, key: "pic|frame" };

  it("reads a part of the frame, in fractions of the frame", () => {
    const part = windowOf(source, { x: 0.5, y: 0.25, w: 0.5, h: 0.5 });
    expect(part.surface).toBe(source.surface);
    expect(part.rect.x).toBeCloseTo(0.35);
    expect(part.rect.y).toBeCloseTo(0.3);
    expect(part.rect.w).toBeCloseTo(0.25);
    expect(part.rect.h).toBeCloseTo(0.2);
  });

  it("names each part apart, so caches keep their grids apart", () => {
    const a = windowOf(source, { x: 0, y: 0, w: 0.5, h: 1 }), b = windowOf(source, { x: 0.5, y: 0, w: 0.5, h: 1 });
    expect(a.key).not.toBe(b.key);
    expect(a.key.startsWith(source.key)).toBe(true);
    expect(windowOf(source, { x: 0, y: 0, w: 0.5, h: 1 }).key).toBe(a.key);
  });
});
