import { describe, expect, it } from "vitest";
import { WORK_PRESETS } from "../presets";
import { EFFECTS } from "../table";
import { EFFECT_PICTURES, LIBRARY, LIBRARY_SERIES, OPENING_IMAGE, libraryImage, libraryKey } from ".";

// The spec's Library decision: never the images made to read as specific works (cs-*), the Orbit images made after a
// creator's work, or the eight that show brand designs.
const BRANDS = ["mj-crystal-car", "mj-crystal-car-2", "mj-meadow-computer", "mj-meadow-booth", "mj-meadow-booth-2", "mj-meadow-booth-3", "mj-blue-field-booth", "mj-blue-field-booth-2"];
const ORBIT = ["orbit-matter", "orbit-ember", "orbit-cobalt", "orbit-violet", "orbit-gold", "orbit-aurora", "orbit-rose"]; // not orbit-station, a kept Space picture
// the ten works pictures were all named cs-…
const dropped = (id: string) => id.startsWith("cs-") || ORBIT.includes(id) || BRANDS.includes(id);

describe("the library", () => {
  it("holds the spec's 513 pictures, every series filled, and none of the dropped ones", () => {
    expect(LIBRARY).toHaveLength(513);
    for (const series of LIBRARY_SERIES) expect(LIBRARY.some((image) => image.series === series), series).toBe(true);
    expect(LIBRARY.filter((image) => image.made === "midjourney")).toHaveLength(224);
    expect(LIBRARY.filter((image) => dropped(image.id))).toEqual([]);
  });

  it("lists each picture once, under a title of its own, in a known series", () => {
    expect(new Set(LIBRARY.map((image) => image.id)).size).toBe(LIBRARY.length);
    expect(new Set(LIBRARY.map((image) => image.title)).size).toBe(LIBRARY.length);
    for (const image of LIBRARY) {
      expect(LIBRARY_SERIES, image.id).toContain(image.series);
      expect(dropped(image.id), image.id).toBe(false);
      expect(image.made, image.id).toBe(image.id.startsWith("mj-") ? "midjourney" : "nano-banana");
    }
    expect(libraryImage(OPENING_IMAGE)).toBeDefined();
    expect(libraryKey("owl", "tile")).toBe("tools/effects/library/owl-t.jpg");
  });

  it("gives every effect a picture of its own", () => {
    expect(Object.keys(EFFECT_PICTURES).sort()).toEqual(EFFECTS.map((effect) => effect.id).sort());
    const pictures = Object.values(EFFECT_PICTURES);
    expect(new Set(pictures).size).toBe(pictures.length);
    for (const id of pictures) expect(libraryImage(id), id).toBeDefined();
  });

  it("holds the picture each preset is shown on", () => {
    for (const preset of WORK_PRESETS) expect(libraryImage(preset.image), preset.post).toBeDefined();
  });
});
