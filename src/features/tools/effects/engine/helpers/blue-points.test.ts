import { describe, expect, it } from "vitest";
import { bluePoints, TILE } from "./blue-points";

/** The smallest torus distance between any two of the first n points. */
function closest(P: Float32Array, n: number): number {
  let d = Infinity;
  for (let a = 0; a < n; a++)
    for (let b = a + 1; b < n; b++) {
      let dx = Math.abs(P[a * 2] - P[b * 2]), dy = Math.abs(P[a * 2 + 1] - P[b * 2 + 1]);
      if (dx > TILE / 2) dx = TILE - dx;
      if (dy > TILE / 2) dy = TILE - dy;
      d = Math.min(d, Math.hypot(dx, dy));
    }
  return d;
}

describe("the blue-noise point tile", () => {
  it("holds a point a cell, each inside the tile, and is the same every time", () => {
    const P = bluePoints();
    expect(P.length).toBe(TILE * TILE * 2);
    expect(P.every((v) => v >= 0 && v < TILE)).toBe(true);
    expect(bluePoints()).toBe(P);
  });

  it("keeps any first n points evenly spread, never clumped", () => {
    const P = bluePoints();
    // n points spread evenly over the tile sit about TILE/√n apart; best-candidate keeps every pair over a third of
    // that, where random points come within a few hundredths
    for (const n of [64, 512, 2048]) expect(closest(P, n)).toBeGreaterThan((0.35 * TILE) / Math.sqrt(n));
  });
});
