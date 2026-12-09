import { describe, expect, it } from "vitest";
import { ARCHIVE_PALETTES, archivePalette } from "../../color/archive-palettes";
import { isHex } from "../../color/oklab";
import { EFFECT_IDS, effectById } from "../effects";
import { isLookId } from "../looks";
import { cropPlacement, WHOLE } from "./crop";
import {
  DEFAULT_PRESET,
  HOUSE_PRESETS,
  LISTED_HOUSE_PRESETS,
  PRESETS,
  WORK_PRESETS,
  designKey,
  presetById,
  presetDesign,
  sameAsPreset,
  workPreset,
} from "./index";

describe("presets", () => {
  it("are Marko's 54 house presets (43 listed, Folio first) and 34 after works, with 23 archive palettes", () => {
    expect(HOUSE_PRESETS).toHaveLength(54);
    expect(LISTED_HOUSE_PRESETS).toHaveLength(43);
    expect(WORK_PRESETS).toHaveLength(34);
    expect(ARCHIVE_PALETTES).toHaveLength(23);
    expect(DEFAULT_PRESET.id).toBe("folio");
    expect(DEFAULT_PRESET.design.look).toBe("folio");
    expect(new Set(PRESETS.map((p) => p.id)).size).toBe(PRESETS.length);
    expect(new Set(ARCHIVE_PALETTES.map((p) => p.post)).size).toBe(23);
  });

  it("hold only designs the renderer can draw: our looks and effects, settings in range", () => {
    for (const { id, design } of PRESETS) {
      const where = `preset ${id}`;
      expect(isLookId(design.look), where).toBe(true);
      expect(design.colours.length, where).toBeGreaterThanOrEqual(2);
      expect(design.colours.length, where).toBeLessThanOrEqual(6);
      expect(design.colours.every((c) => isHex(c) && c === c.toLowerCase()), where).toBe(true);
      expect(design.size, where).toBeGreaterThanOrEqual(0.5);
      expect(design.size, where).toBeLessThanOrEqual(2);
      for (const value of [design.warp, design.extra]) expect(value >= 0 && value <= 1, where).toBe(true);
      expect(design.speed >= 0 && design.speed <= 2, where).toBe(true);
      expect(Number.isInteger(design.seed) && design.seed >= 0, where).toBe(true);
      expect(design.centre.every((v) => v >= -1 && v <= 1), where).toBe(true);
      expect(new Set(design.effects.map((e) => e.id)).size, where).toBe(design.effects.length);
      for (const setting of design.effects) {
        const effect = effectById(setting.id);
        expect(effect, `${where}: ${setting.id}`).toBeDefined();
        expect(setting.a >= 0 && setting.a <= 1 && setting.b >= 0 && setting.b <= 1, where).toBe(true);
        expect(setting.modes.length, where).toBeLessThanOrEqual(effect!.modes.length);
        setting.modes.forEach((choice, i) => expect(choice >= 0 && choice < effect!.modes[i].options.length, where).toBe(true));
      }
    }
  });

  it("leave out the looks from X posts and keep the work presets' ids as their posts' slugs", () => {
    expect(PRESETS.some((p) => p.id.startsWith("x-") || p.design.look.startsWith("x-"))).toBe(false);
    for (const preset of WORK_PRESETS) {
      expect(preset.id).toBe(preset.post);
      expect(preset.post).toMatch(/^[a-z0-9]+(?:-[a-z0-9]+)*$/);
      const [x, y, w, h] = preset.crop;
      expect(x >= 0 && y >= 0 && w > 0 && h > 0 && x + w <= 1 + 1e-9 && y + h <= 1 + 1e-9, preset.id).toBe(true);
    }
    for (const palette of ARCHIVE_PALETTES) {
      expect(palette.colours).toHaveLength(5);
      expect(palette.colours.every(isHex)).toBe(true);
    }
    expect(archivePalette("7-8")?.colours[0]).toBe("#0b252d");
    expect(archivePalette("nope")).toBeUndefined();
  });

  it("carry his settings over, his y-up focus turned into our y-down centre", () => {
    // presets.js (dd71277): shader-dial focus [-.3, .3], x .7, scale 1.2; 7-8 focus [.3, .2]
    const dial = workPreset("shader-dial")!.design;
    expect([dial.centre[0], dial.centre[1], dial.extra, dial.size]).toEqual([-0.3, -0.3, 0.7, 1.2]);
    expect(workPreset("7-8")!.design.centre).toEqual([0.3, -0.2]);
    expect(workPreset("folio")).toBeUndefined();
    expect(presetById("folio")?.kind).toBe("house");
  });

  it("give a design with the mirror off and each effect's modes filled in", () => {
    const hole = presetDesign(workPreset("black-hole-mp4")!);
    expect(hole.mirror).toEqual([false, false]);
    expect(hole.effects).toEqual([{ id: "ascii", a: 0.05, b: 0.45, modes: [1, 2] }]);
    const folio = presetDesign(DEFAULT_PRESET);
    expect(folio.effects!.every((e) => e.modes.length === effectById(e.id)!.modes.length)).toBe(true);
  });

  it("know a design that is the preset exactly, whatever order its effects were added in", () => {
    const preset = PRESETS.find((p) => p.design.effects.length > 1) ?? DEFAULT_PRESET;
    const design = presetDesign(preset);
    expect(sameAsPreset(design, preset)).toBe(true);
    expect(sameAsPreset({ ...design, effects: [...(design.effects ?? [])].reverse(), centre: [design.centre[0] + 0, -0 + design.centre[1]] }, preset)).toBe(true);
    expect(sameAsPreset({ ...design, size: design.size + 0.05 }, preset)).toBe(false);
    expect(sameAsPreset({ ...design, mirror: [true, false] }, preset)).toBe(false);
    expect(sameAsPreset({ ...design, colours: [...design.colours].reverse() }, preset)).toBe(design.colours.join() === [...design.colours].reverse().join());
    expect(designKey({ ...design, colours: design.colours.map((c) => c.toUpperCase()) })).toBe(designKey(design));
    expect(EFFECT_IDS.length).toBeGreaterThan(0);
  });
});

describe("crop placement", () => {
  const covers = (crop: readonly [number, number, number, number], media: { width: number; height: number }, box: { width: number; height: number }) => {
    const p = cropPlacement(crop, media, box);
    const [x, y, w, h] = crop;
    const [left, top, right, bottom] = [p.left + x * p.width, p.top + y * p.height, p.left + (x + w) * p.width, p.top + (y + h) * p.height];
    expect(left).toBeLessThanOrEqual(1e-6);
    expect(top).toBeLessThanOrEqual(1e-6);
    expect(right).toBeGreaterThanOrEqual(box.width - 1e-6);
    expect(bottom).toBeGreaterThanOrEqual(box.height - 1e-6);
    // centred: as much of the crop cut off on each side
    expect(left + right).toBeCloseTo(box.width, 6);
    expect(top + bottom).toBeCloseTo(box.height, 6);
    return p;
  };

  it("fits the whole picture of the same shape exactly", () => {
    expect(covers(WHOLE, { width: 1600, height: 900 }, { width: 800, height: 450 })).toEqual({ width: 800, height: 450, left: 0, top: 0 });
  });

  it("zooms to the crop, filling the box and centring it", () => {
    expect(covers([0.25, 0.25, 0.5, 0.5], { width: 1000, height: 1000 }, { width: 500, height: 500 })).toEqual({ width: 1000, height: 1000, left: -250, top: -250 });
    covers([0, 0, 0.095, 1], { width: 1920, height: 1080 }, { width: 1200, height: 800 });
    covers([0.22, 0.3, 0.58, 0.24], { width: 1080, height: 1350 }, { width: 390, height: 844 });
    covers(WHOLE, { width: 1000, height: 500 }, { width: 500, height: 500 });
  });
});
