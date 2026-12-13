import { describe, expect, it } from "vitest";
import { WIPE_SIZE } from "./effects/fogpane";
import { EFFECT_CATEGORIES, EFFECTS, type EffectEntry, effectById, effectsIn } from "./table";

// The spec's list of the 80 effects (`.scratch/image-effects/spec.md`, "Effects"), in its order.
const SPEC: Record<string, string[]> = {
  print: ["Halftone", "Barrier grid", "Gooey halftone", "Newsprint", "Typewriter", "Riso", "Screen print", "Duotone", "Comic", "Receipt", "Letterpress", "Stamp", "Banknote", "Linocut", "Mezzotint"],
  pixel: ["ASCII", "Pixel", "Dither", "Flip-dot", "LED wall", "Digital rain", "CRT", "Voxel", "Tracker"],
  glitch: ["Glitch", "JPEG", "VHS", "Pixel stretch", "Photocopy", "Dust", "Burn"],
  drawn: ["Line art", "Iron filings", "String art", "Sketch", "Crosshatch", "Lines", "Stipple", "Pointillism", "Contour", "Ridges", "One line", "Paint"],
  glass: ["Stained glass", "Glass", "Foggy window", "Lens", "Compound eye", "Prism lens", "Shatter", "Water", "Distort", "Kaleidoscope", "Focus", "Motion"],
  light: ["Depth scan", "Heat glow", "Film", "Wet plate", "Photogram", "Infrared", "Thermal", "Light", "Long exposure", "Luminous fog", "Veil", "Palette"],
  material: ["Sequin", "Chrome", "Fuse beads", "Holo", "Felt", "Knit", "Embroidery", "Cross-stitch", "Bricks", "Mosaic", "Cutout", "Paper", "Flow"],
};

/** Every label a person can read for an effect: its name, words, settings, options and colours. */
function words(effect: EffectEntry): string[] {
  const { colours } = effect;
  const choices = [...effect.settings, ...(colours.fixed ? [colours.fixed] : [])].flatMap((s) => [s.label, ...(s.type === "choice" ? s.options.map((o) => o.label) : [])]);
  return [effect.name, effect.description, ...choices, ...colours.roles.map((r) => r.label), ...(colours.original ? [colours.original.custom.label] : [])];
}

describe("the effects table", () => {
  it("holds the spec's 80 effects in its 7 categories and its order", () => {
    expect(EFFECTS).toHaveLength(80);
    expect(EFFECT_CATEGORIES.map((c) => c.label)).toEqual(["Print", "Pixel", "Glitch", "Drawn", "Glass and lens", "Light and colour", "Material"]);
    expect(Object.fromEntries(EFFECT_CATEGORIES.map((c) => [c.id, effectsIn(c.id).length]))).toEqual({ print: 15, pixel: 9, glitch: 7, drawn: 12, glass: 12, light: 12, material: 13 });
    expect(EFFECTS.map((e) => e.name)).toEqual(EFFECT_CATEGORIES.flatMap((c) => SPEC[c.id]));
    // The table runs category by category, so an effect's place never depends on another category's.
    expect(EFFECTS.map((e) => e.category)).toEqual(EFFECT_CATEGORIES.flatMap((c) => SPEC[c.id].map(() => c.id)));
    expect(new Set(EFFECTS.map((e) => e.id)).size).toBe(80);
  });

  it("credits open-source code or data only where an effect is built on it, in one line", () => {
    expect(EFFECTS.filter((e) => e.credit).map((e) => [e.id, e.credit])).toEqual([
      ["heatglow", "Built on Paper's open-source heatmap shader"],
      ["perler", "Bead colours from maxcleme's open-source bead colour table"],
    ]);
  });

  it("ships none of the dropped effects, kinds or settings", () => {
    for (const id of ["datachips", "lcd", "recgrid", "pointcloud", "glyphpix", "horizon", "orbit", "typeset"]) expect(effectById(id), id).toBeUndefined();
    // Stained glass keeps only its Full window, so it has no Window choice at all.
    expect(effectById("stained")!.settings.map((s) => s.key)).not.toContain("frame");
    // Lines › Angles turns by tone only: no Sweep.
    expect(effectById("lines")!.settings.map((s) => s.key)).not.toContain("sweep");
    // Glass › Pixel is held back.
    const glass = effectById("reeded")!.settings.find((s) => s.key === "glass");
    expect(glass?.type === "choice" && glass.options.map((o) => o.value)).not.toContain("pixel");
  });

  it("applies the four renames", () => {
    expect(effectById("dome")!.name).toBe("Compound eye");
    expect(effectById("wind")!.name).toBe("Long exposure");
    expect(effectById("perler")!.name).toBe("Fuse beads");
    const retro = effectById("dither")!.colours.fixed;
    expect(retro?.options.find((o) => o.value === "eink")?.label).toBe("E-paper colour");
    const all = EFFECTS.flatMap(words).join("\n");
    for (const old of ["Dome tiles", "Light wind", "Perler", "E-ink", "E ink"]) expect(all, old).not.toContain(old);
  });

  it("names no creator, artist, rival or brand", () => {
    const all = EFFECTS.flatMap(words).join("\n");
    expect(all).not.toMatch(/@|\bafter\b/i);
    for (const name of ["Portra", "Ektachrome", "CineStill", "Tri-X", "Kodak", "Aerochrome", "Matrix", "Apple", "Lichtenstein", "Feininger", "Komura", "Kolář", "Ditther", "ASCII Magic", "Kuwahara"]) {
      // Whole words: the film stock "Portrait" is fine, "Portra" is not.
      expect(all, name).not.toMatch(new RegExp(`(?<![\\p{L}])${name}(?![\\p{L}])`, "u"));
    }
  });

  it("opens Compound eye on one picture, not repeated", () => {
    expect(effectById("dome")!.settings.find((s) => s.key === "copy")).toMatchObject({ value: 0 });
  });

  it("gives every setting a default it can hold and every condition a setting to read", () => {
    for (const effect of EFFECTS) {
      const keys = new Set([...effect.settings.map((s) => s.key), ...(effect.colours.fixed ? [effect.colours.fixed.key] : []), ...(effect.colours.original ? ["colour"] : [])]);
      for (const setting of [...effect.settings, ...(effect.colours.fixed ? [effect.colours.fixed] : [])]) {
        const at = `${effect.id}.${setting.key}`;
        if (setting.type === "number") {
          expect(setting.min, at).toBeLessThan(setting.max);
          expect(setting.value, at).toBeGreaterThanOrEqual(setting.min);
          expect(setting.value, at).toBeLessThanOrEqual(setting.max);
        } else if (setting.type === "choice") {
          expect(setting.options.length, at).toBeGreaterThan(1);
          expect(setting.options.map((o) => o.value), at).toContain(setting.value);
          for (const [kind, brings] of Object.entries(setting.brings ?? {})) {
            expect(setting.options.map((o) => o.value), at).toContain(kind);
            for (const [key, v] of Object.entries(brings)) { // a setting, or a colour role (Line art's Outline opens on colours of its own)
              const role = effect.colours.roles.some((r) => r.key === key);
              expect(keys.has(key) || role, `${at} brings ${key}`).toBe(true);
              if (role) expect(v, `${at} brings ${key}`).toMatch(/^#[0-9a-f]{6}$/);
            }
          }
        } else expect(setting.value.length, at).toBeLessThanOrEqual(setting.maxLength);
        for (const condition of setting.when ?? []) expect(keys.has(condition.key), `${at} reads ${condition.key}`).toBe(true);
      }
      for (const role of effect.colours.roles) expect(role.value, `${effect.id}.${role.key}`).toMatch(/^#[0-9a-f]{6}$|^$/);
      if (effect.kind) expect(keys.has(effect.kind), `${effect.id} kind`).toBe(true);
      expect(effect.ownColours && effect.colours.roles.length, `${effect.id} keeps the picture's colours`).toBeFalsy();
    }
  });

  it("gives Foggy window's wipe size the range the effect works it out with", () => {
    const size = effectById("fogpane")!.settings.find((s) => s.key === "size");
    expect(size?.type === "number" && { min: size.min, max: size.max, value: size.value }).toEqual(WIPE_SIZE);
  });
});
