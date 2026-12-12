import { describe, expect, it } from "vitest";
import { Strokes } from "./strokes";

describe("pen work for the GPU's marks", () => {
  it("lays a polyline out as a stroke a segment, scaled from the full render to the size drawn", () => {
    const pen = new Strokes({ width: 50, height: 40 }, { width: 100, height: 80 });
    pen.line([0, 0, 10, 0, 10, 20], 4, 0.5, [1, 2, 3]);
    expect(pen.count).toBe(2);
    expect([...pen.marks]).toEqual([0, 0, 5, 0, 2, 0.5, 1, 2, 3, 5, 0, 5, 10, 2, 0.5, 1, 2, 3]);
  });

  it("draws a dot as a stroke of no length, as wide as the dot, and grows past its first room", () => {
    const pen = new Strokes({ width: 10, height: 10 }, { width: 10, height: 10 });
    for (let i = 0; i < 3000; i++) pen.dot(i, 1, 2, 1, [0, 0, 0]);
    expect(pen.count).toBe(3000);
    expect([...pen.marks.subarray(2999 * 9, 2999 * 9 + 5)]).toEqual([2999, 1, 2999, 1, 4]);
  });
});
