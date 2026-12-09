import { describe, expect, it } from "vitest";
import { ghash } from "../random";
import { groundLift, groundModel, kthSmallest } from "./ground";

// The plain-ground model: a subject alone on a smooth light ground (a product shot) is found as its distance from
// that ground; a busy or dark frame edge means a photo, and nothing changes.

const COLS = 60, ROWS = 40;

/** A light field: a ground (a gentle gradient, or noise), a dark disc in the middle. */
function scene(ground: (x: number, y: number) => number, disc = 0.15): Float32Array {
  const T = new Float32Array(COLS * ROWS);
  for (let y = 0; y < ROWS; y++)
    for (let x = 0; x < COLS; x++) T[y * COLS + x] = Math.hypot(x + 0.5 - COLS / 2, y + 0.5 - ROWS / 2) < 9 ? disc : ground(x, y);
  return T;
}
const at = (f: Float32Array, x: number, y: number) => f[y * COLS + x];

describe("groundModel", () => {
  it("finds a subject on a smooth light ground, gradient and all", () => {
    const { k, distance } = groundModel(scene((x, y) => 0.75 + 0.1 * (x / COLS) - 0.05 * (y / ROWS)), COLS, ROWS);
    expect(k).toBeGreaterThan(0.9);
    expect(at(distance!, 30, 20)).toBeGreaterThan(0.9);
    expect(at(distance!, 4, 4)).toBeLessThan(0.1);
    expect(at(distance!, 55, 35)).toBeLessThan(0.1);
  });

  it("sees no ground when the frame's edge is busy or dark", () => {
    expect(groundModel(scene((x, y) => 0.6 + 0.5 * (ghash(x, y, 1) - 0.5)), COLS, ROWS)).toEqual({ k: 0, distance: null });
    expect(groundModel(scene(() => 0.2, 0.9), COLS, ROWS)).toEqual({ k: 0, distance: null });
  });
});

describe("groundLift", () => {
  it("turns a plain ground dark and its subject light", () => {
    const T = scene(() => 0.8), lifted = groundLift(T, COLS, ROWS);
    expect(at(lifted, 30, 20)).toBeGreaterThan(0.9);
    expect(at(lifted, 4, 4)).toBeLessThan(0.1);
  });

  it("gives a photo back as it was", () => {
    const T = scene((x, y) => 0.6 + 0.5 * (ghash(x, y, 1) - 0.5));
    expect(groundLift(T, COLS, ROWS)).toBe(T);
  });
});

describe("kthSmallest", () => {
  it("reads what a sort would, duplicates and all", () => {
    for (const n of [1, 2, 7, 100, 1001]) {
      const values = Float32Array.from({ length: n }, (_, i) => Math.round(ghash(i, n, 3) * 20) / 20), sorted = values.slice().sort();
      for (const k of [0, n >> 1, Math.floor(n * 0.97), n - 1]) expect(kthSmallest(values.slice(), k)).toBe(sorted[k]);
    }
  });
});
