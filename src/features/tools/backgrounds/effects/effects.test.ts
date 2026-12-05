import { describe, expect, it } from "vitest";
import { EFFECT_PRELUDE } from "../renderer/glsl";
import { EFFECTS, EFFECT_GROUPS, EFFECT_IDS, EFFECT_MENU, changesEveryFrame, effectById, effectDefaults, effectTileSetting } from ".";

const names = (ids: readonly string[]) => ids.map((id) => effectById(id)!.name);

describe("the effects list", () => {
  it("holds the spec's 29 effects in its six groups, in the picker's order", () => {
    expect(EFFECTS).toHaveLength(29);
    expect(new Set(EFFECTS.map((effect) => effect.id)).size).toBe(29);
    expect([...EFFECT_MENU].sort()).toEqual([...EFFECT_IDS].sort());
    const byGroup = Object.fromEntries(EFFECT_GROUPS.map((group) => [group, names(EFFECT_MENU.filter((id) => effectById(id)!.group === group))]));
    expect(byGroup).toEqual({
      Glass: ["Drops", "Rain", "Shatter", "Blocks", "Reeds", "Glass card", "Ripple"],
      Light: ["Bloom", "Halation", "Shade", "Motes", "Torch"],
      Material: ["Mercury", "Soap", "Relief", "Lenticular"],
      Lens: ["Droste", "Prism", "Smear", "Vignette"],
      Print: ["Engrave", "Misprint", "Isolines", "Halftone", "Dither"],
      Screen: ["Pixels", "ASCII", "Scan", "Grain"],
    });
    // the picker's groups follow one another
    const groups = EFFECT_MENU.map((id) => effectById(id)!.group);
    expect(groups.filter((group, i) => group !== groups[i - 1])).toEqual([...EFFECT_GROUPS]);
  });

  it("stacks in a fixed order: light before the tone pass, then the finished picture; Droste and Smear first, Grain last", () => {
    const stages = EFFECTS.map((effect) => effect.stage);
    expect(stages.indexOf("display")).toBe(stages.lastIndexOf("linear") + 1);
    expect(EFFECTS.map((effect) => effect.id).slice(0, 2)).toEqual(["droste", "smear"]);
    expect(EFFECTS.filter((effect) => effect.stage === "linear").at(-1)?.id).toBe("vignette");
    expect(EFFECTS.at(-1)?.id).toBe("grain");
    // print and screen effects work on the finished picture, at its final size
    for (const effect of EFFECTS) {
      if (effect.group === "Print" || effect.group === "Screen") expect(effect.stage, effect.id).toBe("display");
    }
  });

  it("has the modes the spec names", () => {
    const modes = (id: string) => effectById(id)!.modes.map((mode) => [mode.label, mode.options]);
    expect(modes("reeds")).toEqual([["Shape", ["Vertical", "Horizontal", "Ring"]]]);
    expect(modes("card")).toEqual([["Shape", ["Card", "Pill", "Circle"]]]);
    expect(modes("halftone")).toEqual([["Ink", ["CMYK", "Mono", "Colour"]]]);
    expect(modes("dither")).toEqual([["Colours", ["Palette", "Duotone", "1-bit"]]]);
    expect(modes("ascii")).toEqual([["Set", ["Classic", "Dense", "Blocks", "Braille", "Binary"]], ["Ink", ["Colour", "Palette", "Paper"]]]);
    expect(effectById("grain")!.b?.label).toBe("Size");
    expect(modes("grain")).toEqual([["Tint", ["Mono", "Colour"]]]);
    expect(modes("smear")).toEqual([["Path", ["Straight", "Flow", "Radial"]]]);
  });

  it("starts every setting and tile setting inside 0..1", () => {
    for (const effect of EFFECTS) {
      for (const setting of [effectDefaults(effect), effectTileSetting(effect)]) {
        for (const value of [setting.a, setting.b]) expect(value, effect.id).toBeGreaterThanOrEqual(0);
        for (const value of [setting.a, setting.b]) expect(value, effect.id).toBeLessThanOrEqual(1);
        expect(setting.modes).toEqual(effect.modes.map(() => 0));
      }
    }
  });

  it("starts ASCII as ink on paper on a light palette, and gives a missing second setting 0.5", () => {
    const ascii = effectById("ascii")!;
    expect(effectDefaults(ascii, ["#f4f1ea", "#fbfaf6", "#d9d4cb"]).modes).toEqual([0, 2]);
    expect(effectDefaults(ascii, ["#07020f", "#3a0a5a", "#ffe14d"]).modes).toEqual([0, 0]);
    expect(effectDefaults(effectById("prism")!).b).toBe(0.5);
    expect(effectTileSetting(effectById("bloom")!)).toMatchObject({ a: 1, b: 0.85 });
  });

  it("keeps drawing a still design only for grain", () => {
    expect(changesEveryFrame([effectDefaults(effectById("grain")!)])).toBe(true);
    expect(changesEveryFrame(EFFECTS.filter((effect) => effect.id !== "grain").map((effect) => effectDefaults(effect)))).toBe(false);
    expect(changesEveryFrame(undefined)).toBe(false);
  });

  it("magnifies the texture effects' tiles (Pixels shows its whole picture, as a mosaic)", () => {
    expect(EFFECTS.filter((effect) => effect.loupe).map((effect) => effect.id).sort()).toEqual(
      ["ascii", "dither", "engrave", "grain", "halftone", "isolines", "misprint"].sort(),
    );
  });
});

describe("the effects' GLSL", () => {
  it("defines fx(uv) once, in our own names, in ASCII", () => {
    for (const effect of EFFECTS) {
      expect(effect.glsl.match(/vec3 fx\(vec2 uv\)/g)?.length, effect.id).toBe(1);
      expect(effect.glsl, effect.id).not.toMatch(/\bu_[a-z]/); // Marko's uniform names
      expect(effect.glsl, effect.id).not.toMatch(/\b(src|asp|loopv|lin2srgb|srgb2lin|oklab2lin|lin2oklab|palDark|palLight|lumS|col0|hh|hgt|vor|scr)\(/);
      expect([...effect.glsl].filter((c) => c.charCodeAt(0) > 127), effect.id).toEqual([]);
      expect(effect.glsl, effect.id).not.toContain("\\"); // no backslash reaches a shader, even in a comment
    }
  });

  it("keeps a blur's light alone for the effects that read only its light", () => {
    const light = EFFECTS.filter((effect) => effect.blur?.light);
    expect(light.map((effect) => effect.id).sort()).toEqual(["engrave", "isolines", "mercury", "relief"]);
    for (const effect of light) {
      // every read of the blur goes through luma() or brightness(): the 16-bit light is all these effects get
      const reads = effect.glsl.split("blurred(").length - 1;
      const throughLight = ["luma(blurred(", "brightness(clamp(blurred("].reduce((n, read) => n + effect.glsl.split(read).length - 1, 0);
      expect(reads, effect.id).toBeGreaterThan(0);
      expect(throughLight, effect.id).toBe(reads);
      expect(effect.blur!.threshold, effect.id).toBe(0);
    }
  });

  it("reads the blur exactly when it asks for one, and only the modes it has", () => {
    for (const effect of EFFECTS) {
      expect(/\bblurred\(/.test(effect.glsl), effect.id).toBe(Boolean(effect.blur));
      if (effect.modes.length < 2) expect(effect.glsl, effect.id).not.toContain("uModes.y");
      if (effect.modes.length < 1) expect(effect.glsl, effect.id).not.toContain("uModes.x");
      expect(effect.glsl, effect.id).not.toMatch(/uModes\.[zw]/);
    }
  });

  it("loops on the phase: stepped motion wraps, so the end of a loop is its start", () => {
    for (const effect of EFFECTS) {
      // steps come from loopStep(), which wraps; nothing floors the phase itself
      expect(effect.glsl, effect.id).not.toMatch(/floor\(\s*uPhase/);
      expect(effect.glsl, effect.id).not.toMatch(/uTime|iTime/);
    }
    expect(EFFECTS.filter((effect) => effect.glsl.includes("loopStep(")).map((effect) => effect.id).sort()).toEqual(["halation", "misprint"]);
    expect(EFFECT_PRELUDE).toContain("float loopStep(float n) { return mod(floor(uPhase / TAU * n + .001), n); }");
    // the same in JavaScript, with the phase as a GPU may divide it at the loop's end
    const loopStep = (ratio: number, n: number) => (((Math.floor(ratio * n + 0.001)) % n) + n) % n;
    for (const n of [8, 48]) {
      expect(loopStep(0, n)).toBe(0);
      expect(loopStep(1 - 2 ** -24, n)).toBe(0); // a hair under the end: the start again
      expect(loopStep(1, n)).toBe(0);
      expect(loopStep(0.5, n)).toBe(n / 2);
    }
  });
});

describe("Bayer's matrix", () => {
  // our GLSL, line for line in JavaScript
  const bayer2 = (x: number, y: number) => {
    const px = ((Math.floor(x) % 2) + 2) % 2;
    const py = ((Math.floor(y) % 2) + 2) % 2;
    return 2 * Math.abs(px - py) + py;
  };
  const ours = (x: number, y: number) => (16 * bayer2(x, y) + 4 * bayer2(x * 0.5, y * 0.5) + bayer2(x * 0.25, y * 0.25)) / 64;
  // the textbook construction: M2 = [0 2; 3 1], M2n = [4Mn 4Mn+2; 4Mn+3 4Mn+1], rows top to bottom
  const textbook = (n: number): number[][] => {
    if (n === 1) return [[0]];
    const m = textbook(n / 2);
    const half = n / 2;
    return Array.from({ length: n }, (_, y) =>
      Array.from({ length: n }, (_, x) => 4 * m[y % half][x % half] + [[0, 2], [3, 1]][Math.floor(y / half)][Math.floor(x / half)]),
    );
  };
  // the widely shared one-liner Marko used: fract(a.x / 2 + a.y * a.y * .75), summed over three scales
  const fract = (v: number) => v - Math.floor(v);
  const oneLiner2 = (x: number, y: number) => fract(Math.floor(x) / 2 + Math.floor(y) * Math.floor(y) * 0.75);
  const oneLiner8 = (x: number, y: number) => oneLiner2(0.25 * x, 0.25 * y) * 0.0625 + oneLiner2(0.5 * x, 0.5 * y) * 0.25 + oneLiner2(x, y);

  it("is the textbook 8x8 matrix, and the same thresholds Marko's one-liner gave", () => {
    const m8 = textbook(8);
    for (let y = 0; y < 16; y++) {
      for (let x = 0; x < 16; x++) {
        expect(ours(x + 0.5, y + 0.5)).toBe(m8[y % 8][x % 8] / 64);
        expect(ours(x, y)).toBeCloseTo(oneLiner8(x, y), 12);
      }
    }
    expect(new Set(m8.flat()).size).toBe(64);
  });

  it("is what the shaders run", () => {
    expect(EFFECT_PRELUDE).toContain("float bayer2(vec2 p) { p = mod(floor(p), 2.); return 2. * abs(p.x - p.y) + p.y; }");
    expect(EFFECT_PRELUDE).toContain("return (16. * bayer2(p) + 4. * bayer2(p * .5) + bayer2(p * .25)) / 64.;");
  });
});

describe("the Halftone", () => {
  const glsl = effectById("halftone")!.glsl;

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
