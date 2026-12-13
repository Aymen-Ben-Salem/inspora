import { describe, expect, it } from "vitest";
import { WORK_PRESETS } from "../effects/presets";
import { ARCHIVE_PALETTES } from "./archive-palettes";
import { hexToOklab } from "./oklab";
import { PALETTE_POOL, POOL_POSTS, poolPalette, publicPalettes, remixPalettes } from "./palette-pool";

describe("the palette pool", () => {
  it("keeps Backgrounds' 23 first, the same palettes in the same places, so its links still name them", () => {
    expect(ARCHIVE_PALETTES).toHaveLength(23);
    expect(PALETTE_POOL.slice(0, 23)).toEqual(ARCHIVE_PALETTES);
    PALETTE_POOL.slice(0, 23).forEach((palette, i) => expect(palette).toBe(ARCHIVE_PALETTES[i]));
  });

  it("adds a palette for the work behind every preset, and the other works his palettes came from", () => {
    expect(PALETTE_POOL).toHaveLength(23 + 84);
    for (const preset of WORK_PRESETS) expect(poolPalette(preset.post), preset.post).toBeDefined();
    expect(new Set(POOL_POSTS).size).toBe(POOL_POSTS.length);
  });

  it("holds two to five colours a palette, darkest first", () => {
    for (const { post, colours } of PALETTE_POOL) {
      expect(colours.length, post).toBeGreaterThanOrEqual(2);
      expect(colours.length, post).toBeLessThanOrEqual(5);
      for (const colour of colours) expect(colour, post).toMatch(/^#[0-9a-f]{6}$/);
    }
    for (const { post, colours } of PALETTE_POOL.slice(23)) {
      const light = colours.map((c) => hexToOklab(c)[0]);
      expect(light, post).toEqual([...light].sort((a, b) => a - b));
    }
  });

  it("offers a palette only while its work is public, Remix only the colourful ones", () => {
    expect(publicPalettes({})).toEqual([]);
    const works = { "footer-section": {}, "1-50": {}, "7-8": {} };
    expect(publicPalettes(works).map((p) => p.post)).toEqual(["7-8", "footer-section", "1-50"]);
    for (const palette of remixPalettes(Object.fromEntries(POOL_POSTS.map((post) => [post, {}])))) {
      expect(palette.colours.filter((c) => Math.hypot(hexToOklab(c)[1], hexToOklab(c)[2]) > 0.05).length, palette.post).toBeGreaterThanOrEqual(3);
    }
  });
});
