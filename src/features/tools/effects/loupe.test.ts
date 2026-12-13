import { describe, expect, it } from "vitest";
import { EFFECTS } from "./table";
import { busiestSpot, CENTRE_SPOT, LOUPE_EFFECTS, loupeOffset, loupeRender } from "./loupe";

/** A grey grid with a checkered patch at (x0, y0), `size` across. */
function grid(width: number, height: number, patch?: { x0: number; y0: number; size: number }) {
  const rgba = new Uint8ClampedArray(width * height * 4).fill(128);
  if (patch) {
    for (let y = patch.y0; y < patch.y0 + patch.size; y++) {
      for (let x = patch.x0; x < patch.x0 + patch.size; x++) {
        const v = (x + y) % 2 ? 255 : 0, i = (y * width + x) * 4;
        rgba[i] = rgba[i + 1] = rgba[i + 2] = v;
      }
    }
  }
  return rgba;
}

describe("loupe tiles", () => {
  it("are for effects we have", () => {
    const ours = new Set(EFFECTS.map((e) => e.id));
    for (const id of LOUPE_EFFECTS) expect(ours.has(id), id).toBe(true);
    expect(LOUPE_EFFECTS.size).toBe(17);
  });

  it("find the busy corner of a picture", () => {
    expect(busiestSpot(grid(60, 42, { x0: 0, y0: 0, size: 12 }), 60, 42)).toEqual({ x: 1 / 6, y: 1 / 6 });
    expect(busiestSpot(grid(60, 42, { x0: 48, y0: 30, size: 12 }), 60, 42)).toEqual({ x: 5 / 6, y: 5 / 6 });
  });

  it("stay in the middle on a flat picture", () => {
    expect(busiestSpot(grid(60, 42), 60, 42)).toEqual(CENTRE_SPOT);
  });

  it("draw 2.5 times bigger and copy a window inside the render", () => {
    const big = loupeRender(320, 224);
    expect(big).toEqual({ width: 800, height: 560 });
    expect(loupeOffset(big, 320, 224, { x: 0, y: 1 })).toEqual({ x: 0, y: 336 });
    expect(loupeOffset(big, 320, 224, CENTRE_SPOT)).toEqual({ x: 240, y: 168 });
  });
});
