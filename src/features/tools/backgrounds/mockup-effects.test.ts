import { expect, it } from "vitest";
import { EFFECTS } from "./mockup-data";
import { EFFECT_DEFINES, effectSwitches, effectUniforms } from "./mockup-effects";
import { stackEffect } from "./mockup-state";

it("gives every effect its own slot, and the shader the same index for it", () => {
  for (const [i, effect] of EFFECTS.entries()) expect(EFFECT_DEFINES).toContain(`#define FX_${effect.id.toUpperCase()} ${i}\n`.trimEnd());
  expect(EFFECT_DEFINES).toContain(`#define NFX ${EFFECTS.length}`);
});

it("packs a stacked effect as on, its two settings and both modes, and leaves the rest off", () => {
  const ascii = { ...stackEffect("ascii", 0.7, 0.2), modes: [3, 2] };
  const values = effectUniforms([ascii]);
  const i = EFFECTS.findIndex((effect) => effect.id === "ascii");
  expect([...values.slice(i * 4, i * 4 + 4)].map((v) => Math.round(v * 100) / 100)).toEqual([1, 0.7, 0.2, 3 + 8 * 2]);
  expect(values.filter((v, k) => Math.floor(k / 4) !== i && v !== 0)).toHaveLength(0);
});

it("switches on only the stacked effects, in index order, so a set always builds the same program", () => {
  const index = (id: string) => EFFECTS.findIndex((effect) => effect.id === id);
  const [low, high] = [index("ascii"), index("grain")].sort((a, b) => a - b);
  expect(effectSwitches([stackEffect("grain"), stackEffect("ascii")])).toBe(`#define on(i) ((i) == ${low} || (i) == ${high})`);
  expect(effectSwitches([stackEffect("ascii"), stackEffect("grain")])).toBe(effectSwitches([stackEffect("grain"), stackEffect("ascii")]));
  expect(effectSwitches([])).toBe("#define on(i) false");
});
