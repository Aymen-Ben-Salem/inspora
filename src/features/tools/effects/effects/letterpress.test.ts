import { describe, expect, it } from "vitest";
import { plateField } from "./letterpress";

// Letterpress's plate on the CPU: how deep each cell is pressed. A subject alone on a plain ground is pressed whole,
// its light parts at least to the middle step, and the ground is left blank; a subject that fills the frame is pressed
// by its tones alone.

const COLS = 60, ROWS = 40;
const at = (x: number, y: number) => Math.hypot(x + 0.5 - COLS / 2, y + 0.5 - ROWS / 2);

/** A light plain ground with a disc on it: `outer` bytes out to `radius`, `inner` bytes inside `core`. */
function disc(radius: number, outer: number, core: number, inner: number) {
  const grid = new Uint8Array(COLS * ROWS * 4).fill(255);
  for (let y = 0; y < ROWS; y++)
    for (let x = 0; x < COLS; x++) {
      const r = at(x, y);
      grid.fill(r < core ? inner : r < radius ? outer : 190, (y * COLS + x) * 4, (y * COLS + x) * 4 + 3);
    }
  return grid;
}

/** The plate's depths at the cells whose distance from the centre passes a test. */
function depths(plate: Float32Array, where: (r: number) => boolean) {
  const out: number[] = [];
  for (let y = 0; y < ROWS; y++) for (let x = 0; x < COLS; x++) if (where(at(x, y))) out.push(plate[y * COLS + x]);
  return out;
}

describe("Letterpress's plate", () => {
  it("presses a subject alone on a plain ground whole and leaves the ground blank", () => {
    const plate = plateField(disc(9, 245, 5, 40), COLS, ROWS, 1.15, 0, false); // a dark core in a wide light rim
    expect(Math.max(...depths(plate, (r) => r > 13))).toBeLessThan(0.05);
    expect(Math.min(...depths(plate, (r) => r > 5.5 && r < 6.5))).toBeGreaterThan(0.5); // the light rim, past the middle cut
    expect(Math.min(...depths(plate, (r) => r < 3))).toBeGreaterThan(0.85); // the dark core, deeper
  });

  it("presses a subject that fills the frame by its tones alone", () => {
    const plate = plateField(disc(16, 40, 4, 245), COLS, ROWS, 1.15, 0, false); // a dark disc with a light spot in it
    expect(Math.max(...depths(plate, (r) => r < 1.5))).toBeLessThan(0.15); // the spot stays paper
    expect(Math.min(...depths(plate, (r) => r > 7 && r < 12))).toBeGreaterThan(0.85);
  });

  it("presses the light tones when inverted", () => {
    const plate = plateField(disc(16, 40, 4, 245), COLS, ROWS, 1.15, 0, true);
    expect(Math.min(...depths(plate, (r) => r < 1.5))).toBeGreaterThan(0.85);
    expect(Math.max(...depths(plate, (r) => r > 7 && r < 12))).toBeLessThan(0.15);
  });
});
