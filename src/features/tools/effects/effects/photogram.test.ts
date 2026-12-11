import { describe, expect, it } from "vitest";
import { keyOf, shrunk } from "./photogram";

// Photogram's key grid: shrunk with a Mitchell cubic as his canvas shrinks it, and keyed off its ground. A fine texture
// that a box average leaves in a plain sky is softened away, so the key still trusts the sky as ground.

/** An RGBA grid from a function of the cell. */
function grid(cols: number, rows: number, rgb: (x: number, y: number) => [number, number, number]): Uint8Array {
  const g = new Uint8Array(cols * rows * 4);
  for (let y = 0; y < rows; y++) for (let x = 0; x < cols; x++) g.set([...rgb(x, y), 255], (y * cols + x) * 4);
  return g;
}

describe("shrunk", () => {
  it("keeps a flat grid flat", () => {
    const out = shrunk(grid(20, 12, () => [40, 120, 200]), 20, 12, 10, 6);
    expect(out.length).toBe(10 * 6 * 4);
    for (let i = 0; i < out.length; i += 4) expect([...out.subarray(i, i + 4)]).toEqual([40, 120, 200, 255]);
  });

  it("softens a one-cell checker to grey away from the edges", () => {
    const out = shrunk(grid(40, 40, (x, y) => ((x + y) % 2 ? [255, 255, 255] : [0, 0, 0])), 40, 40, 20, 20);
    for (let y = 2; y < 18; y++) for (let x = 2; x < 18; x++) expect(Math.abs(out[(y * 20 + x) * 4] - 127.5)).toBeLessThan(3);
  });
});

describe("keyOf", () => {
  const sky = (x: number, y: number): [number, number, number] => [150 + y, 190 + y / 2, 235]; // a gentle gradient

  it("trusts a plain ground and finds the subject on it", () => {
    const k = keyOf(grid(80, 50, (x, y) => (Math.hypot(x - 40, y - 25) < 12 ? [40, 30, 20] : sky(x, y))), 80, 50);
    expect(k.conf).toBeGreaterThan(0.9);
    expect(k.M[25 * 80 + 40]).toBeGreaterThan(0.9);
    expect(k.M[5 * 80 + 5]).toBeLessThan(0.1);
  });

  it("doubts a busy frame edge", () => {
    const k = keyOf(grid(80, 50, (x, y) => ((x * 7 + y * 13) % 5 < 2 ? [30, 90, 20] : [200, 220, 120])), 80, 50);
    expect(k.conf).toBeLessThan(0.3);
  });
});
