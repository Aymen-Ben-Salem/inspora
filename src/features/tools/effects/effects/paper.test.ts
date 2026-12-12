import { describe, expect, it } from "vitest";
import { creased, foldsOf } from "./paper";

// Paper's crease grid while Crumple is dragged: each step adds or takes away only the creases that changed, and the
// grid it reaches is the one laid from scratch, to the bit.

describe("the crease grid", () => {
  for (const fold of ["crumpled", "wrinkled"])
    it(`reached step by step is the grid laid from scratch (${fold})`, () => {
      const scratch = creased(120, 90, fold, 16, 3, 5).out;
      let state = creased(120, 90, fold, 20, 3, 5);
      for (const cells of [17, 9, 12, 15, 16]) state = creased(120, 90, fold, cells, 3, 5, state);
      expect(state.out).toEqual(scratch);
      expect(Array.from(state.out.subarray(0, 4 * 120 * 90)).some((v) => v !== 0)).toBe(true);
    });

  it("starts again when anything but Crumple changes", () => {
    const from = creased(64, 48, "crumpled", 10, 3, 5);
    expect(creased(64, 48, "crumpled", 12, 3, 6, from).out).toEqual(creased(64, 48, "crumpled", 12, 3, 6).out);
    expect(creased(64, 48, "folded", 12, 4, 6, creased(64, 48, "folded", 12, 3, 6)).out).toEqual(creased(64, 48, "folded", 12, 4, 6).out);
  });

  it("keeps a grid it laid, a new array for each new one", () => {
    const a = foldsOf(64, 48, "crumpled", 10, 3, 9), b = foldsOf(64, 48, "crumpled", 11, 3, 9);
    expect(b).not.toBe(a);
    expect(foldsOf(64, 48, "crumpled", 10, 3, 9)).toBe(a);
    expect(Array.from(b)).toEqual(Array.from(creased(64, 48, "crumpled", 11, 3, 9).out));
  });
});
