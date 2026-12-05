import { describe, expect, it } from "vitest";
import { effectSource } from "../renderer/programs";
import { EFFECTS } from ".";
import { IMPROVED_EFFECTS, IMPROVED_NOTES, improvedHalftone, isImproved } from "./improved";

const FOUR = ["bloom", "halation", "halftone", "mercury"];
const improved = IMPROVED_EFFECTS.filter((effect) => isImproved(effect.id));

describe("the improved effects", () => {
  it("are the same 29 in the same stacking order, with only four drawn differently", () => {
    expect(IMPROVED_EFFECTS.map((effect) => effect.id)).toEqual(EFFECTS.map((effect) => effect.id));
    IMPROVED_EFFECTS.forEach((effect, i) => {
      const current = EFFECTS[i];
      if (!isImproved(effect.id)) return expect(effect, effect.id).toBe(current);
      // the same name, group, stage, settings, modes and tile: a link or a stack opens the same on both tabs
      const { glsl, blur, ...rest } = effect;
      const { glsl: currentGlsl, blur: currentBlur, ...currentRest } = current;
      expect(rest, effect.id).toEqual(currentRest);
      expect(glsl, effect.id).not.toBe(currentGlsl);
      expect(Boolean(blur), effect.id).toBe(Boolean(currentBlur));
    });
    expect(improved.map((effect) => effect.id).sort()).toEqual(FOUR);
    expect(Object.keys(IMPROVED_NOTES).sort()).toEqual(FOUR);
  });

  it("follow the effects' GLSL rules", () => {
    for (const effect of improved) {
      expect(effect.glsl.match(/vec3 fx\(vec2 uv\)/g)?.length, effect.id).toBe(1);
      expect([...effect.glsl].filter((c) => c.charCodeAt(0) > 127), effect.id).toEqual([]);
      expect(effect.glsl, effect.id).not.toContain("\\");
      expect(/\bblurred\(/.test(effect.glsl), effect.id).toBe(Boolean(effect.blur));
      if (effect.modes.length < 2) expect(effect.glsl, effect.id).not.toContain("uModes.y");
      if (effect.modes.length < 1) expect(effect.glsl, effect.id).not.toContain("uModes.x");
      expect(effect.glsl, effect.id).not.toMatch(/floor\(\s*uPhase|uTime|iTime/);
      for (const targets8bit of [false, true]) expect(effectSource(effect, targets8bit), effect.id).toContain(effect.glsl);
    }
    // Projector's steps wrap with the loop
    expect(improved.find((effect) => effect.id === "halation")!.glsl).toContain("loopStep(48.)");
  });

  it("keep Mercury on the blur's light alone, so it gets that light in 16 bits without float targets", () => {
    const mercury = improved.find((effect) => effect.id === "mercury")!;
    expect(mercury.blur).toMatchObject({ light: true, threshold: 0 });
    const reads = mercury.glsl.split("blurred(").length - 1;
    expect(reads).toBeGreaterThan(0);
    expect(mercury.glsl.split("luma(blurred(").length - 1).toBe(reads);
  });
});

describe("the improved Halftone", () => {
  const glsl = improvedHalftone.glsl;

  it("ranks a cell's points so that inking where rank < v covers exactly v of the cell", () => {
    // the fit as the shader has it, with the shader's own numbers
    const fit = glsl.match(/t \* \(([.\d]+) - ([.\d]+) \* l \+ t \* \(([.\d]+) \+ ([.\d]+) \* l - ([.\d]+) \* t\)\)/);
    expect(fit).not.toBeNull();
    const [c0, c1, c2, c3, c4] = fit!.slice(1).map(Number);
    const rank = (x: number, y: number) => {
      const p = Math.cos(2 * Math.PI * x) + Math.cos(2 * Math.PI * y);
      const t = Math.min(Math.abs(p) * 0.5, 1);
      const l = Math.log(Math.max(t, 1e-6));
      return 0.5 - 0.5 * Math.sign(p) * t * (c0 - c1 * l + t * (c2 + c3 * l - c4 * t));
    };
    const n = 500;
    const ranks = new Float64Array(n * n);
    for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) ranks[j * n + i] = rank((i + 0.5) / n - 0.5, (j + 0.5) / n - 0.5);
    ranks.sort();
    for (let v = 0.02; v < 1; v += 0.04) {
      let below = 0;
      while (below < ranks.length && ranks[below] < v) below++;
      expect(Math.abs(below / ranks.length - v), `v = ${v.toFixed(2)}`).toBeLessThan(0.002);
    }
  });

  it("sizes a round dot for its area with the soft edge's own ink", () => {
    // the shader's edgeRadius(), run as it is written
    const body = glsl.match(/float edgeRadius\(float a\) \{ return ([^;]+); \}/);
    expect(body).not.toBeNull();
    const edgeRadius = new Function("a", `return ${body![1].replace(/\bsqrt\(/g, "Math.sqrt(").replace(/\bpow\(/g, "Math.pow(")};`) as (a: number) => number;
    // a round dot with a one-pixel linear edge, coverage clamp(r - distance + 1/2), summed in rings
    const inked = (r: number) => {
      let area = 0;
      const step = 1e-4;
      for (let d = step / 2; d < r + 0.5; d += step) area += 2 * Math.PI * d * Math.min(1, Math.max(0, r - d + 0.5)) * step;
      return area;
    };
    for (const a of [0.05, 0.3, 1, Math.PI / 3, 2, 8, 40]) expect(inked(edgeRadius(a)), `a = ${a}`).toBeCloseTo(a, 3);
  });
});
