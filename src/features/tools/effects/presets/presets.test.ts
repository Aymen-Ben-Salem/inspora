import { describe, expect, it } from "vitest";
import { offeredHousePresets, offeredWorkPresets } from "../built";
import { libraryImage } from "../library";
import { HOUSE_PRESETS, PRESET_POSTS, WORK_PRESETS, presetById } from ".";

// Ticket 13: his 74 presets (styles.js), each mapped to its work in the catalog by the work's own poster (read-only, on Preview and
// production: the table is in the ticket's Comments). The preset stores the post, its effect's settings and the library
// picture its tile is drawn on; everything about the work comes from the catalog on the server.

/** His presets (dd71277, styles.js), by the slug of the work each is after, in his order. */
const HIS_PRESETS = [
  "footer-section", "fitness-and-healthcare-brand", "minimalist-quantum", "storage-scanne", "day-night-toggle", "hero-section1",
  "heart-rate-tracker", "grassland-special", "shark-on-vacation", "crumpled-piece-of-paper", "postage-stamps", "progressive-blur",
  "holo-3d-card-effect", "liquid-glass", "product-comps", "soft-fluid-systems", "1-50", "1-15", "5-2", "1-8", "x-post-cards",
  "run-to-the-hills", "scenic-footer-section", "hero-section", "i-will-survive", "maple-research-cards", "1-40", "4-8", "1-25",
  "1-visualexploration", "wafer-page", "ai-agent-dashboard", "pixel-art-farm", "pigeon-online", "black-hole-mp4", "dither-cards",
  "medicine-to-my-soul", "dither-and-ascii-card", "6-4", "club-playing-cards", "quartr-meta", "horse-racing", "chasing",
  "brand-work", "4-4", "kayaks-on-the-water", "shark-ascii-animation", "moving-mountains", "train-animation", "composer-mockup",
  "stamp-style-cards", "glyphblue", "discord-and-liveblocks-ui-cards", "github-contribution-graph", "ai-visual-platform",
  "fluid-liquid-card-carousel", "2-3", "feature-menu", "3-7", "1-14", "1-33", "mega-menu", "7-7", "vintage-stamp-collage",
  "ticket-stub", "1-46", "auracore-landing-page", "1-4", "glass-recorder", "portfolio-gameboy", "photo-download-ui-design", "2-8",
  "4-6", "2-5",
];

/**
 * The eleven that opened on a picture the spec dropped (the ten made for their works, cs-*, and a phone box), on a
 * kept picture chosen so as not to restage the work: no felt spheres under the glass capsule, no hands for the hands,
 * no clouds for the cloud works.
 */
const REPICKED: Readonly<Record<string, string>> = {
  "hero-section1": "mj-carousel-horse",
  "7-7": "hourglass",
  "vintage-stamp-collage": "tuscan-hills",
  "ticket-stub": "desert-house",
  "1-46": "ballet-shadow",
  "auracore-landing-page": "owl-dark",
  "glass-recorder": "calla",
  "photo-download-ui-design": "glass-bottle-sun",
  "2-8": "flamingo-pink",
  "4-6": "pomegranate",
  "2-5": "lotus-pond",
};

const TONE_RANGES = { contrast: [0.5, 2], light: [-0.5, 0.5], grain: [0, 1], glow: [0, 1], chroma: [0, 1], vignette: [0, 1] } as const;

describe("the presets' mapping", () => {
  it("keeps all 74 of his presets, each once, after the work it was made after", () => {
    expect(WORK_PRESETS.map((p) => p.post)).toEqual(HIS_PRESETS);
    expect(PRESET_POSTS).toEqual(HIS_PRESETS);
  });

  it("opens each on a kept library picture, the eleven on dropped ones on our new picks", () => {
    for (const preset of WORK_PRESETS) {
      expect(libraryImage(preset.image), `${preset.post}: ${preset.image}`).toBeDefined();
      expect(preset.image.startsWith("cs-"), preset.post).toBe(false);
    }
    const picks = Object.fromEntries(WORK_PRESETS.filter((p) => Object.hasOwn(REPICKED, p.post)).map((p) => [p.post, p.image]));
    expect(picks).toEqual(REPICKED);
    // each new pick is one no other preset uses
    for (const image of Object.values(REPICKED)) expect(WORK_PRESETS.filter((p) => p.image === image), image).toHaveLength(1);
  });

  it("holds a tone the layer can take as it is", () => {
    for (const preset of WORK_PRESETS) {
      for (const [key, value] of Object.entries(preset.tone ?? {})) {
        expect(Object.keys(TONE_RANGES), `${preset.post}.${key}`).toContain(key);
        const [min, max] = TONE_RANGES[key as keyof typeof TONE_RANGES];
        expect(value as number, `${preset.post}.${key}`).toBeGreaterThanOrEqual(min);
        expect(value as number, `${preset.post}.${key}`).toBeLessThanOrEqual(max);
      }
    }
  });

  it("keeps our nine house presets as data, each an effect the engine draws", () => {
    expect(HOUSE_PRESETS).toHaveLength(9);
    expect(offeredHousePresets()).toEqual([...HOUSE_PRESETS]);
    for (const effect of HOUSE_PRESETS) expect(presetById(`house:${effect}`), effect).toEqual({ kind: "house", effect });
  });
});

describe("a hidden preset", () => {
  it("shows only while its work is public: the catalog's works are the only list it is offered from", () => {
    expect(offeredWorkPresets({})).toEqual([]);
    const some = { "7-7": {}, "2-5": {}, "a-work-with-no-preset": {} };
    expect(offeredWorkPresets(some).map((p) => p.post)).toEqual(["7-7", "2-5"]);
    expect(offeredWorkPresets(Object.fromEntries(HIS_PRESETS.map((post) => [post, {}])))).toHaveLength(74);
  });

  it("is still read back from a saved design, so its credit can hide without losing the layer", () => {
    expect(presetById("7-7")).toMatchObject({ kind: "work", post: "7-7", effect: "stamp" });
    expect(presetById("not-a-preset")).toBeNull();
  });
});
