import { describe, expect, it } from "vitest";
import { EFFECTS } from "../effects";
import type { EffectModule } from "../effects/types";
import { LOOKS, lookById } from "../looks";
import { FLIP } from "./glsl";
import { effectSource, lookSource, passSource, type LookVariant, type PassName } from "./programs";

const PASSES: PassName[] = ["tone", "resolve", "flip", "blur-down", "blur-up", "blur-down-display", "blur-up-display"];
const VARIANTS: LookVariant[] = ["single", "pre-pass", "with-pre-pass"];
const linearEffect: EffectModule = {
  id: "test-linear",
  name: "Test",
  group: "Glass",
  stage: "linear",
  a: { label: "A", value: 0.5 },
  b: null,
  modes: [],
  glsl: "vec3 fx(vec2 uv) { return source(uv); }",
};
const displayEffect: EffectModule = { ...linearEffect, id: "test-display", stage: "display" };

const everySource = () => [
  ...LOOKS.flatMap((look) => VARIANTS.flatMap((variant) => [lookSource(look, variant, false), lookSource(look, variant, true)])),
  ...PASSES.flatMap((pass) => [passSource(pass, false), passSource(pass, true)]),
  ...[linearEffect, displayEffect, ...EFFECTS].flatMap((effect) => [effectSource(effect, false), effectSource(effect, true)]),
];

describe("program sources", () => {
  it("start with the GLSL ES 3.00 version line, then the switches", () => {
    const folio = lookById("folio");
    expect(lookSource(folio, "single", false).split("\n")[0]).toBe("#version 300 es");
    expect(lookSource(folio, "single", true).split("\n").slice(0, 2)).toEqual(["#version 300 es", "#define TARGETS_8BIT"]);
    const contours = lookById("contours");
    expect(lookSource(contours, "pre-pass", false).split("\n")[1]).toBe("#define PRE_PASS");
    expect(lookSource(contours, "with-pre-pass", false).split("\n")[1]).toBe("#define USE_PRE_PASS");
    for (const source of everySource()) expect(source.startsWith("#version 300 es\n")).toBe(true);
  });

  it("hold only ASCII, which every browser's shader compiler takes", () => {
    for (const source of everySource()) expect([...source].filter((c) => c.charCodeAt(0) > 127)).toEqual([]);
  });

  it("give each look one program of its own: the look's scene and the shared prelude, nothing of another look", () => {
    for (const look of LOOKS) {
      const source = lookSource(look, "single", false);
      expect(source).toContain(look.glsl);
      expect(source.match(/vec3 scene\(vec2 p\)/g)?.length, look.id).toBe(look.id === "contours" ? 2 : 1);
      for (const other of LOOKS) if (other !== look) expect(source.includes(other.glsl), `${look.id} holds ${other.id}`).toBe(false);
    }
  });

  it("wrap an effect in the pass for its stage", () => {
    expect(effectSource(linearEffect, false)).toContain("outColor = storeLinear(fx(");
    expect(effectSource(displayEffect, false)).toContain("outColor = storeDisplay(fx(");
  });

  it("give each effect one program of its own: its fx and the shared preludes, nothing of another effect", () => {
    for (const effect of EFFECTS) {
      const source = effectSource(effect, false);
      expect(source).toContain(effect.glsl);
      expect(source).toContain(effect.stage === "linear" ? "outColor = storeLinear(fx(" : "outColor = storeDisplay(fx(");
      for (const other of EFFECTS) if (other !== effect) expect(source.includes(other.glsl), `${effect.id} holds ${other.id}`).toBe(false);
    }
  });

  it("blur a display effect's picture as sRGB, kept as it is", () => {
    expect(passSource("blur-down-display", true).split("\n").slice(0, 3)).toEqual(["#version 300 es", "#define TARGETS_8BIT", "#define DISPLAY_PICTURE"]);
    expect(passSource("blur-up-display", false)).toContain("#define DISPLAY_PICTURE");
    expect(passSource("blur-down", true)).not.toContain("#define DISPLAY_PICTURE");
  });

  it("turn the finished picture over as it is: Mirror adds no dither of its own", () => {
    expect(FLIP).toContain("texelFetch(uSource, p, 0)");
    expect(FLIP).not.toContain("storeDisplay");
  });

  it("dither the finished picture, and every 8-bit picture between passes", () => {
    const tone = passSource("tone", false);
    expect(tone).toContain("storeDisplay(");
    expect(passSource("tone", true)).toContain("#define TARGETS_8BIT");
  });
});
