import { describe, expect, it } from "vitest";
import { lightField, stretchedLight } from "../grid";
import { fieldEAOf, lightFieldEA } from "./tone-ea";

// The edge-aware light field: a dark subject on a grey ground keeps its ground (no pale halo round it), and a weak
// edge is still pushed apart, as the plain light field does.

const COLS = 60, ROWS = 40;

/**
 * A grey ground with a disc in the middle, as RGBA bytes, and a black and a white patch in two corners, so the light
 * is not stretched: what the tests see is the local contrast alone.
 */
function disc(ground: number, inside: number): Uint8Array {
  const g = new Uint8Array(COLS * ROWS * 4);
  for (let y = 0; y < ROWS; y++)
    for (let x = 0; x < COLS; x++) {
      let v = Math.hypot(x + 0.5 - COLS / 2, y + 0.5 - ROWS / 2) < 8 ? inside : ground;
      if (x < 6 && y < 6) v = 0;
      if (x >= COLS - 6 && y >= ROWS - 6) v = 255;
      g.set([v, v, v, 255], (y * COLS + x) * 4);
    }
  return g;
}

/** The mean of a field over the cells whose distance from the middle lies in [r0, r1). */
function ring(f: Float32Array, r0: number, r1: number): number {
  let sum = 0, n = 0;
  for (let y = 0; y < ROWS; y++)
    for (let x = 0; x < COLS; x++) {
      const d = Math.hypot(x + 0.5 - COLS / 2, y + 0.5 - ROWS / 2);
      if (d >= r0 && d < r1) {
        sum += f[y * COLS + x];
        n++;
      }
    }
  return sum / n;
}

/** The mean of the ground far from the disc and the corners: the left side's middle. */
function far(f: Float32Array): number {
  let sum = 0, n = 0;
  for (let y = 12; y < 28; y++)
    for (let x = 0; x < 8; x++) {
      sum += f[y * COLS + x];
      n++;
    }
  return sum / n;
}

describe("lightFieldEA", () => {
  it("leaves the ground beside a strong edge as it is far away, where the plain field lifts it into a halo", () => {
    const grid = disc(150, 20);
    const plain = lightField(grid, COLS, ROWS), aware = lightFieldEA(grid, COLS, ROWS);
    const halo = (f: Float32Array) => ring(f, 8, 10) - far(f);
    expect(halo(plain)).toBeGreaterThan(0.05);
    expect(Math.abs(halo(aware))).toBeLessThan(0.02);
  });

  it("pushes a weak edge apart as the plain field does", () => {
    const grid = disc(150, 162), step = 12 / 255;
    const edge = (f: Float32Array) => ring(f, 6, 8) - ring(f, 8, 10);
    const plain = edge(lightField(grid, COLS, ROWS)), aware = edge(lightFieldEA(grid, COLS, ROWS));
    expect(aware).toBeGreaterThan(step * 1.3);
    expect(aware).toBeGreaterThan(plain * 0.8);
  });

  it("is the stretched light alone at amount 0", () => {
    const grid = disc(150, 20);
    expect(lightFieldEA(grid, COLS, ROWS, 0)).toEqual(stretchedLight(grid, COLS, ROWS));
  });

  it("is worked out once per grid and amount", () => {
    const grid = disc(150, 20);
    expect(fieldEAOf(grid, COLS, ROWS, 0.35)).toBe(fieldEAOf(grid, COLS, ROWS, 0.35));
    expect(fieldEAOf(grid, COLS, ROWS, 0.35)).not.toBe(fieldEAOf(grid, COLS, ROWS, 1.2));
  });
});
