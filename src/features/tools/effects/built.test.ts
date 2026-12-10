import { describe, expect, it } from "vitest";
import { BUILT_EFFECTS, canDraw, drawable } from "./built";
import { EFFECTS, type EffectEntry, effectById } from "./table";

describe("what the editor offers", () => {
  it("is the effects the engine can draw, in the table's order", () => {
    expect(BUILT_EFFECTS.length).toBeGreaterThanOrEqual(5);
    expect(BUILT_EFFECTS.every((effect) => !effect.unbuilt)).toBe(true);
    expect(BUILT_EFFECTS.map((e) => e.id)).toEqual(EFFECTS.filter((e) => BUILT_EFFECTS.includes(e)).map((e) => e.id));
  });

  it("leaves out an effect or a kind that isn't built yet", () => {
    expect(canDraw("halftone")).toBe(true);
    expect(canDraw("halftone", { shape: "square" })).toBe(true);
    expect(canDraw("no-such-effect")).toBe(false);
    // Halftone as it would be before its ticket, and with its Square kind still to come: the table itself runs out of
    // unbuilt effects and kinds as tickets 07 to 12 land
    const halftone = effectById("halftone")!;
    const squareToCome: EffectEntry = {
      ...halftone,
      settings: halftone.settings.map((s) => (s.type === "choice" && s.key === "shape" ? { ...s, options: s.options.map((o) => (o.value === "square" ? { ...o, unbuilt: true as const } : o)) } : s)),
    };
    expect(drawable({ ...halftone, unbuilt: true })).toBe(false);
    expect(drawable(squareToCome, { shape: "square" })).toBe(false);
    expect(drawable(squareToCome, { shape: "round" })).toBe(true);
    expect(drawable(squareToCome)).toBe(true);
    expect(drawable(undefined)).toBe(false);
  });
});
