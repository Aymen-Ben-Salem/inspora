import { describe, expect, it } from "vitest";
import { ghash } from "../random";
import { kthSmallest } from "../grid";
import { aloneOnGround, groundModel, ringGround } from "./ground";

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

describe("ringGround", () => {
  const field = (f: (x: number, y: number) => number) => Float32Array.from({ length: COLS * ROWS }, (_, i) => f(i % COLS, Math.floor(i / COLS)));

  it("is a gradient across the frame itself, from a ring one cell wide", () => {
    const B = field((x, y) => 0.5 + 0.3 * (x / (COLS - 1)) - 0.2 * (y / (ROWS - 1))), G = ringGround(B, COLS, ROWS, 1);
    for (let i = 0; i < G.length; i++) expect(G[i]).toBeCloseTo(B[i], 5);
  });

  it("reads only the frame's edge ring, so a subject in the middle leaves the ground as it was", () => {
    const ground = (x: number, y: number) => 0.75 + 0.1 * (x / COLS) - 0.05 * (y / ROWS);
    expect(Array.from(ringGround(scene(ground), COLS, ROWS, 3))).toEqual(Array.from(ringGround(field(ground), COLS, ROWS, 3)));
  });
});

describe("aloneOnGround", () => {
  it("keeps the ground for one subject standing alone on it", () => {
    const T = scene(() => 0.8);
    expect(aloneOnGround(T, COLS, ROWS)).toEqual(groundModel(T, COLS, ROWS));
  });

  it("lets go of the ground when the subject fills the frame", () => {
    const T = new Float32Array(COLS * ROWS).fill(0.8);
    for (let y = 6; y < 34; y++) for (let x = 10; x < 50; x++) T[y * COLS + x] = 0.15;
    expect(groundModel(T, COLS, ROWS).k).toBeGreaterThan(0.9);
    expect(aloneOnGround(T, COLS, ROWS).k).toBe(0);
  });

  it("sees no ground in a photo", () => {
    expect(aloneOnGround(scene((x, y) => 0.6 + 0.5 * (ghash(x, y, 1) - 0.5)), COLS, ROWS)).toEqual({ k: 0, distance: null });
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
