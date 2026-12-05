import { describe, expect, it } from "vitest";
import { EFFECTS } from "../effects";
import type { EffectModule } from "../effects/types";
import { LOOKS, lookById } from "../looks";
import { FLIP } from "./glsl";
import { effectSource, lookSource, passSource, type LookVariant, type PassName } from "./programs";

const PASSES: PassName[] = [
  "tone", "resolve", "flip", "blur-down", "blur-up", "blur-down-display", "blur-up-display",
  "blur-down-light", "blur-up-light", "blur-down-light-display", "blur-up-light-display",
];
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

  it("give an effect that reads only the blur's light that light in 16 bits, without float targets only", () => {
    const byId = (id: string) => EFFECTS.find((effect) => effect.id === id)!;
    for (const id of ["mercury", "relief", "isolines", "engrave"]) {
      expect(effectSource(byId(id), true), id).toContain("#define BLUR_LIGHT");
      expect(effectSource(byId(id), false), id).not.toContain("#define BLUR_LIGHT");
    }
    for (const id of ["bloom", "drops", "torch"]) expect(effectSource(byId(id), true), id).not.toContain("#define BLUR_LIGHT");
    expect(passSource("blur-down-light-display", true).split("\n").slice(0, 4)).toEqual(["#version 300 es", "#define TARGETS_8BIT", "#define DISPLAY_PICTURE", "#define BLUR_LIGHT"]);
    expect(passSource("blur-up-light", true)).not.toContain("#define DISPLAY_PICTURE");
    expect(passSource("blur-down", true)).not.toContain("#define BLUR_LIGHT");
  });

  it("store 16 bits of light in two 8-bit channels that filter to the filtered light", () => {
    const glsl = passSource("blur-down-light", true);
    expect(glsl).toContain("vec4 storeLight16(float v) { float x = clamp(v, 0., 1.) * 255., whole = floor(x); return vec4(whole / 255., x - whole, 0., 1.); }");
    expect(glsl).toContain("float loadLight16(vec4 t) { return t.r + t.g / 255.; }");
    // the same in JavaScript, each channel landing in 8 bits as a GPU stores it
    const byte = (f: number) => Math.round(Math.min(1, Math.max(0, f)) * 255) / 255;
    const store = (v: number) => {
      const x = Math.min(1, Math.max(0, v)) * 255;
      const whole = Math.floor(x);
      return [byte(whole / 255), byte(x - whole)];
    };
    const load = ([r, g]: number[]) => r + g / 255;
    let worst = 0;
    for (let i = 0; i <= 2000; i++) {
      const v = i / 2000;
      const w = (i % 37) / 36; // a filtered read between two neighbouring texels
      const a = store(v);
      const b = store(Math.min(1, v + 0.0137));
      const filtered = load([a[0] * (1 - w) + b[0] * w, a[1] * (1 - w) + b[1] * w]);
      worst = Math.max(worst, Math.abs(load(a) - v), Math.abs(filtered - (v * (1 - w) + Math.min(1, v + 0.0137) * w)));
    }
    expect(worst).toBeLessThan(1e-5); // 16 bits; 8 would be 2e-3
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
