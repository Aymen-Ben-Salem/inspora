import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { bytesOf, type Harness, openHarness } from "../testing/browser";

// gpu.squares, against the CPU's own way of laying the squares down one after another (his Dust specks): each pixel a
// square touches takes the share of it the square covers, a square under a pixel a faint pixel.

const W = 12, H = 8, GROUND = [240, 240, 240, 255];

/** The squares laid down on the CPU, rounding to bytes after each, as a canvas's ImageData does. */
function reference(squares: readonly number[]): Uint8ClampedArray {
  const d = new Uint8ClampedArray(W * H * 4).map((_, i) => GROUND[i % 4]), clamp01 = (v: number) => Math.min(1, Math.max(0, v));
  for (let p = 0; p < squares.length; p += 7) {
    const [cx, cy, z, opacity, r, g, b] = squares.slice(p, p + 7), h = z / 2, a0 = opacity * Math.min(1, z * z), thin = z < 1 ? 1 - z : 0;
    const x0 = Math.max(0, Math.floor(cx - h)), x1 = Math.min(W - 1, Math.ceil(cx + h) - 1), y0 = Math.max(0, Math.floor(cy - h)), y1 = Math.min(H - 1, Math.ceil(cy + h) - 1);
    for (let y = y0; y <= y1; y++)
      for (let x = x0; x <= x1; x++) {
        const a = a0 * clamp01(Math.min(x + 1, cx + h) - Math.max(x, cx - h) + thin) * clamp01(Math.min(y + 1, cy + h) - Math.max(y, cy - h) + thin), o = (y * W + x) * 4;
        d[o] += (r - d[o]) * a;
        d[o + 1] += (g - d[o + 1]) * a;
        d[o + 2] += (b - d[o + 2]) * a;
      }
  }
  return d;
}

let harness: Harness;
beforeAll(async () => {
  harness = await openHarness();
}, 120_000);
afterAll(() => harness?.close());

const drawn = async (squares: number[]) => bytesOf(await harness.page.evaluate(([w, h, g, s]) => window.H.squares(w, h, g, s), [W, H, GROUND, squares] as const));

describe("squares laid over a surface", () => {
  it.each([
    ["one on whole pixels", [4, 3, 2, 1, 200, 30, 40]],
    ["one between pixels, half opaque", [5.3, 4.6, 3.2, 0.5, 20, 60, 220]],
    ["one under a pixel", [2.4, 2.7, 0.4, 0.9, 0, 0, 0]],
    ["one across the edge", [0.5, 7.2, 3, 1, 10, 200, 10]],
    ["two overlapping, the later on top", [6, 4, 4, 0.8, 255, 0, 0, 7, 4.5, 3, 0.7, 0, 0, 255]],
  ])("lays %s as the CPU does", async (_, squares) => {
    const gpu = await drawn(squares), cpu = reference(squares);
    let worst = 0;
    for (let i = 0; i < cpu.length; i++) worst = Math.max(worst, Math.abs(gpu[i] - cpu[i]));
    expect(worst).toBeLessThanOrEqual(1);
  });

  it("leaves the alpha channel as it was", async () => {
    const gpu = await drawn([6, 4, 4, 0.5, 0, 0, 0]);
    for (let i = 3; i < gpu.length; i += 4) expect(gpu[i]).toBe(255);
  });
});
