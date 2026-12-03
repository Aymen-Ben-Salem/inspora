import { expect, it } from "vitest";
import { EFFECTS } from "./mockup-data";
import { EFFECT_DEFINES, effectUniforms } from "./mockup-effects";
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
