import { describe, expect, it } from "vitest";
import { bandPick } from "./band";

// The band's side and depth: away from the subject, as deep as the gap allows, the effect's own side on a tie.

const cols = 40, rows = 20;
/** A subject filling the columns from `from` to `to` (fractions of the width), every row. */
const columns = (from: number, to: number) => ({ cols, rows, mask: Float32Array.from({ length: cols * rows }, (_, k) => ((k % cols) + 0.5) / cols >= from && ((k % cols) + 0.5) / cols < to ? 1 : 0) });
const FROM_RIGHT = [-1, 0] as const, FROM_LEFT = [1, 0] as const;

describe("bandPick", () => {
  it("eats in from the side away from the subject", () => {
    expect(bandPick(columns(0.6, 0.9), 400, 200, [FROM_RIGHT, FROM_LEFT], 0.24, 0.45, 0.05).i).toBe(1);
    expect(bandPick(columns(0.1, 0.4), 400, 200, [FROM_LEFT, FROM_RIGHT], 0.24, 0.45, 0.05).i).toBe(1);
  });

  it("goes as deep as the gap allows, short of the subject by the margin", () => {
    const { w } = bandPick(columns(0, 0.6), 400, 200, [FROM_RIGHT], 0.24, 0.45, 0.05);
    expect(w).toBeGreaterThan(0.3);
    expect(w).toBeLessThanOrEqual(0.36);
  });

  it("keeps the first direction when the subject leaves both sides alike", () => {
    expect(bandPick(columns(0.45, 0.55), 400, 200, [FROM_LEFT, FROM_RIGHT], 0.24, 0.45, 0.05).i).toBe(0);
    expect(bandPick(columns(0.45, 0.55), 400, 200, [FROM_RIGHT, FROM_LEFT], 0.24, 0.45, 0.05).i).toBe(0);
  });

  it("goes the full depth with no subject at all", () => {
    expect(bandPick(columns(2, 3), 400, 200, [FROM_RIGHT], 0.24, 0.45, 0.05).w).toBeCloseTo(0.45, 6);
  });
});
