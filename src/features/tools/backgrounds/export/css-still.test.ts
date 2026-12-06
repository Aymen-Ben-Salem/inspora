import { describe, expect, it } from "vitest";
import { LOOKS } from "../looks";
import { PRESETS, presetDesign } from "../presets";
import { lookDesign } from "../renderer/look-design";
import { cssStill, hasOwnStill } from "./css-still";

/** The value's top-level layers (commas inside a gradient's brackets aren't between layers). */
function layers(value: string): string[] {
  const out: string[] = [];
  let depth = 0;
  let start = 0;
  for (let i = 0; i < value.length; i++) {
    if (value[i] === "(") depth++;
    else if (value[i] === ")") depth--;
    else if (value[i] === "," && depth === 0) {
      out.push(value.slice(start, i).trim());
      start = i + 1;
    }
  }
  out.push(value.slice(start).trim());
  return out;
}

describe("the CSS still", () => {
  it("has a recipe for every look", () => {
    for (const look of LOOKS) expect(hasOwnStill(look.id), look.id).toBe(true);
  });

  it("is a well-formed background for every look and preset: gradients over the first colour, old syntax only", () => {
    const designs = [...LOOKS.map((look) => lookDesign(look)), ...PRESETS.map((preset) => presetDesign(preset))];
    for (const design of designs) {
      const value = cssStill(design);
      const all = layers(value);
      let depth = 0;
      for (const ch of value) {
        depth += ch === "(" ? 1 : ch === ")" ? -1 : 0;
        expect(depth).toBeGreaterThanOrEqual(0);
      }
      expect(depth, design.look).toBe(0);
      expect(all.at(-1), design.look).toBe(design.colours[0]);
      for (const layer of all.slice(0, -1)) expect(layer, design.look).toMatch(/^(repeating-)?(linear|radial|conic)-gradient\(/);
      expect(value).not.toMatch(/color-mix|NaN|undefined|Infinity/);
    }
  });

  it("turns over with the mirror, but keeps things on the centre where they are", () => {
    const flame = lookDesign(LOOKS.find((look) => look.id === "flame")!);
    expect(cssStill({ ...flame, mirror: [false, true] })).not.toBe(cssStill(flame));
    expect(cssStill({ ...flame, mirror: [false, true] })).toContain("at 50% -4%");
    const ring = lookDesign(LOOKS.find((look) => look.id === "ring")!);
    expect(cssStill({ ...ring, centre: [0.5, 0] })).toContain("25% 50% / 200% 200% no-repeat");
    expect(cssStill({ ...ring, centre: [0.5, 0], mirror: [true, true] })).toContain("25% 50% / 200% 200% no-repeat");
  });

  it("is the same every time for a design", () => {
    const bokeh = lookDesign(LOOKS.find((look) => look.id === "bokeh")!);
    expect(cssStill(bokeh)).toBe(cssStill(bokeh));
    expect(cssStill({ ...bokeh, seed: 4 })).not.toBe(cssStill(bokeh));
  });
});
