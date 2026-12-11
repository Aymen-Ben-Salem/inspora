import { describe, expect, it } from "vitest";
import { defaultValues } from "../design";
import { WORK_PRESETS } from "../presets";
import { effectById } from "../table";
import { settleLayer, settleValues } from "./values";

const dither = effectById("dither")!;
const halftone = effectById("halftone")!;

describe("a layer's values as the engine draws them", () => {
  it("fills in every default", () => {
    expect(settleValues(dither, {})).toEqual(defaultValues(dither));
  });

  it("clamps numbers to their range and step, and drops what isn't a number", () => {
    expect(settleValues(dither, { detail: 9999 }).detail).toBe(640);
    expect(settleValues(dither, { detail: 120.4 }).detail).toBe(120);
    expect(settleValues(dither, { gap: 0.123 }).gap).toBe(0.12);
    expect(settleValues(dither, { detail: "lots" }).detail).toBe(240);
    expect(settleValues(dither, { detail: Number.NaN }).detail).toBe(240);
  });

  it("keeps only options the effect has and the engine can draw", () => {
    expect(settleValues(dither, { method: "floyd" }).method).toBe("floyd");
    expect(settleValues(dither, { method: "magic" }).method).toBe("bayer");
    expect(settleValues(dither, { method: "blue" }).method).toBe("blue");
    expect(settleValues(dither, { retro: "eink" }).retro).toBe("eink");
    // a kind marked unbuilt is the setting's default until a ticket builds it
    const unbuiltBlue = { ...dither, settings: dither.settings.map((s) => (s.type === "choice" && s.key === "method" ? { ...s, options: s.options.map((o) => (o.value === "blue" ? { ...o, unbuilt: true as const } : o)) } : s)) };
    expect(settleValues(unbuiltBlue, { method: "blue" }).method).toBe("bayer");
  });

  it("cuts text to its length in characters, never through one", () => {
    const word = settleValues(effectById("ascii")!, { word: "🙂".repeat(30) }).word as string;
    expect([...word]).toEqual(Array(24).fill("🙂"));
  });

  it("checks colours and the Custom or Original switch", () => {
    expect(settleValues(halftone, { ink: "#FF0000", paper: "red" })).toMatchObject({ ink: "#ff0000", paper: "#efebe2" });
    expect(settleValues(halftone, { colour: "image" }).colour).toBe("image");
    expect(settleValues(halftone, { colour: "rainbow" }).colour).toBe("ink");
  });

  it("keeps a palette as up to eight colours in lower case, or as a palette's name", () => {
    const duotone = effectById("duotone")!;
    expect(settleValues(duotone, { pal: "#F2115E,#7e2178" }).pal).toBe("#f2115e,#7e2178");
    expect(settleValues(duotone, { pal: Array(10).fill("#123456").join(",") }).pal).toBe(Array(8).fill("#123456").join(","));
    expect(settleValues(duotone, { pal: "sunset-3" }).pal).toBe("sunset-3");
    for (const bad of ["#12345", "#123456,", "#123456;#654321", "Sunset 3"]) expect(settleValues(duotone, { pal: bad }).pal, bad).toBeUndefined();
  });

  it("draws every preset's palette", () => {
    const withPalette = WORK_PRESETS.filter((preset) => typeof preset.values.pal === "string");
    expect(withPalette.length).toBeGreaterThan(0);
    for (const preset of withPalette) {
      const effect = effectById(preset.effect)!, colours = String(preset.values.pal).split(",").length;
      expect(settleLayer(effect, { values: preset.values, tone: effect.tone }).colours.palette, preset.post).toHaveLength(Math.min(8, colours));
    }
  });
});
