import { describe, expect, it } from "vitest";
import { mulberry32 } from "../random";
import { offGround } from "./off-ground";

const cols = 60, rows = 40;

/** A grid of RGBA bytes from a colour a cell. */
function grid(colour: (x: number, y: number) => [number, number, number]): Uint8Array {
  const g = new Uint8Array(cols * rows * 4);
  for (let y = 0; y < rows; y++)
    for (let x = 0; x < cols; x++) {
      const c = colour(x, y), k = (y * cols + x) * 4;
      g.set([...c, 255], k);
    }
  return g;
}

describe("standing off a plain ground", () => {
  it("finds a subject on a graded studio ground, the gradient itself counting as ground", () => {
    const D = offGround(grid((x, y) => (Math.hypot(x - 30, y - 20) < 9 ? [40, 30, 120] : [200 + x * 0.5, 200 + y * 0.4, 196])), cols, rows);
    expect(D).not.toBeNull();
    expect(D![20 * cols + 30]).toBeGreaterThan(0.2); // the disc
    expect(D![3 * cols + 5]).toBeLessThan(0.02); // the ground, gradient and all
    expect(D![35 * cols + 55]).toBeLessThan(0.02);
  });

  it("finds no ground on a busy picture", () => {
    const random = mulberry32(3);
    expect(offGround(grid(() => [random() * 255, random() * 255, random() * 255]), cols, rows)).toBeNull();
  });
});
