import { describe, expect, it } from "vitest";
import { PALETTE_POOL, poolPalette, remixPalettes } from "../color/palette-pool";
import { coloursAllFrom } from "../color/palette";
import { drawable } from "./built";
import { layerColours, readable } from "./colours";
import { settleCredits } from "./credits";
import { type Design, type Layer, allSettings, initialDesign, presetLayer, readValues } from "./design";
import { HOUSE_PRESETS, WORK_PRESETS } from "./presets";
import { remix, variations } from "./takes";
import { effectById } from "./table";

const palettes = remixPalettes(Object.fromEntries(PALETTE_POOL.map((p) => [p.post, {}])));

/** A layer the tool can hold and draw as it is: its effect in the table and built, every value one it takes. */
function expectSound(layer: Layer, where: string) {
  const effect = effectById(layer.effect);
  expect(effect, where).toBeDefined();
  expect(drawable(effect, layer.values), where).toBe(true);
  const keys = new Set([...allSettings(effect!).map((s) => s.key), ...effect!.colours.roles.map((r) => r.key), "colour", "pal"]);
  for (const key of Object.keys(layer.values)) expect(keys.has(key), `${where}: ${layer.effect}.${key}`).toBe(true);
  expect(readValues(effect!, layer.values), where).toEqual(layer.values);
}

/** Whether the layer's palette credit is one the editor keeps: every colour it shows is that palette's, and it reads. */
function expectCredited(layer: Layer, where: string) {
  const effect = effectById(layer.effect)!;
  const palette = poolPalette(layer.palette)!;
  expect(palette, where).toBeDefined();
  expect(coloursAllFrom(layerColours(effect, layer.values), palette.colours), where).toBe(true);
  expect(readable(effect, layer.values), where).toBe(true);
  expect(settleCredits({ layers: [layer] }).layers[0], where).toBe(layer);
}

describe("Variations", () => {
  const preset = WORK_PRESETS.find((p) => p.post === "footer-section")!;
  const below = { ...presetLayer({ effect: "riso" }), id: "below" };
  const design: Design = { ...initialDesign(), layers: [below, { ...presetLayer(preset), id: "top" }] };

  it("deals six takes on the picked layer, the others as they were", () => {
    const takes = variations(design, 1, { layer: "top", palettes });
    expect(takes).toHaveLength(6);
    for (const take of takes) {
      expect(take.layers[0]).toBe(below);
      expect(take.layers[1].id).toBe("top");
      expect(take.layers[1]).not.toEqual(design.layers[1]);
    }
    // the picked layer, else the top one
    expect(variations(design, 1, { layer: "below", palettes }).every((t) => t.layers[1] === design.layers[1])).toBe(true);
    expect(variations(design, 1, { palettes })).toEqual(takes);
  });

  it("gives the same seed the same takes, and another seed others", () => {
    expect(variations(design, 4, { palettes })).toEqual(variations(design, 4, { palettes }));
    expect(variations(design, 5, { palettes })).not.toEqual(variations(design, 4, { palettes }));
  });

  it("brings colours from the pool to two takes, credited and readable", () => {
    for (let seed = 1; seed <= 12; seed++) {
      const takes = variations(design, seed, { palettes });
      for (const i of [1, 4]) expectCredited(takes[i].layers[1], `seed ${seed}, take ${i + 1}`);
    }
  });

  it("offers six of the house presets on a design with no layer", () => {
    const takes = variations({ ...initialDesign(), layers: [] }, 2, { palettes });
    expect(takes).toHaveLength(6);
    for (const take of takes) expect(HOUSE_PRESETS).toContain(take.layers[0].effect);
  });

  it("never makes a value the effect can't take, on any effect", () => {
    for (const layer of WORK_PRESETS.map((p) => presetLayer(p))) {
      for (const take of variations({ ...initialDesign(), layers: [layer] }, 3, { palettes })) expectSound(take.layers[0], `${layer.preset}`);
    }
  });
});

describe("Remix", () => {
  const design: Design = { ...initialDesign(), frame: "4:5", picture: { kind: "library", id: "owl" } };

  it("starts from a house preset, on the same picture, frame and text, in a pool palette credited to its work", () => {
    for (let seed = 1; seed <= 60; seed++) {
      const remixed = remix(design, seed, palettes);
      expect(remixed.picture).toEqual(design.picture);
      expect(remixed.frame).toBe("4:5");
      expect(remixed.texts).toBe(design.texts);
      expect(remixed.layers.length).toBeGreaterThanOrEqual(1);
      expect(remixed.layers.length).toBeLessThanOrEqual(2);
      expectCredited(remixed.layers[0], `seed ${seed}`);
      expect(HOUSE_PRESETS as readonly string[], `seed ${seed}`).toContain(remixed.layers[0].effect);
      for (const layer of remixed.layers) {
        expectSound(layer, `seed ${seed}`);
        expect(layer.preset, `seed ${seed}`).toBeNull();
      }
      if (remixed.layers[1]) expect(effectById(remixed.layers[1].effect)!.category).not.toBe(effectById(remixed.layers[0].effect)!.category);
    }
  });

  it("gives the same seed the same remix, and with no public palette the effect's own colours", () => {
    expect(remix(design, 9, palettes)).toEqual(remix(design, 9, palettes));
    expect(remix(design, 9, []).layers[0].palette).toBeNull();
  });
});
