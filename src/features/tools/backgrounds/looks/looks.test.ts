import { describe, expect, it } from "vitest";
import { isHex } from "../../color/oklab";
import { DEFAULT_LOOK, LOOKS, LOOK_IDS, defaultExtra, isLookId, lookById } from ".";

// The 29 looks Marko rebuilt from X posts (from: 'x-…' at dd71277): the team keeps them out.
const X_LOOKS = [
  "thermal", "curtain", "paper", "panes", "filament", "dotfield", "pearl", "stipple", "pillows", "cloudsea", "marble", "blobs",
  "northern", "starburst", "holo", "chladni", "daisies", "crease", "frames", "opal", "rim", "panels", "plaster", "moire", "pleats",
  "tokens", "linescreen", "flare", "smokering",
];

describe("the looks", () => {
  it("are the 27 kept from Marko's Backgrounds, light ones first, Folio opening", () => {
    expect(LOOKS.map((look) => look.name)).toEqual([
      "Folio", "Wash", "Frost", "Beam", "Dune", "Haze", "Caustics", "Blinds",
      "Mesh", "Silk", "Satin", "Aurora", "Orb", "Horizon", "Chrome", "Ribbons", "Halo", "Ring", "Swirl", "Flame",
      "Contours", "Liquid", "Eclipse", "Rays", "Drift", "Edge", "Bokeh",
    ]);
    expect(LOOKS.map((look) => look.id)).toEqual([...LOOK_IDS]);
    expect(new Set(LOOK_IDS).size).toBe(27);
    expect(DEFAULT_LOOK.id).toBe("folio");
  });

  it("leave out every look rebuilt from an X post", () => {
    for (const id of X_LOOKS) expect(isLookId(id), id).toBe(false);
    expect(LOOKS.filter((look) => look.id.startsWith("x-"))).toEqual([]);
  });

  it("credit the two Inspora works their shapes were built after, and nothing else", () => {
    const credited = LOOKS.filter((look) => look.shapeAfter).map((look) => [look.id, look.shapeAfter?.post, look.shapeAfter?.creator.handle]);
    expect(credited).toEqual([
      ["ribbons", "voice-model", "studiobakers"],
      ["contours", "moving-mountains", "nicforey"],
    ]);
  });

  it("each have their own colours, an optional setting of their own and words for the prompt", () => {
    for (const look of LOOKS) {
      expect(look.palette.length, look.id).toBeGreaterThanOrEqual(2);
      expect(look.palette.length, look.id).toBeLessThanOrEqual(6);
      for (const colour of look.palette) expect(isHex(colour), `${look.id} ${colour}`).toBe(true);
      if (look.extra) {
        expect(look.extra.label.length, look.id).toBeGreaterThan(0);
        expect(look.extra.value, look.id).toBeGreaterThanOrEqual(0);
        expect(look.extra.value, look.id).toBeLessThanOrEqual(1);
      }
      expect(defaultExtra(look)).toBe(look.extra?.value ?? 0.5);
      expect(look.about.length, look.id).toBeGreaterThan(10);
      expect(look.promptWords.length, look.id).toBeGreaterThan(30);
      expect(look.promptWords, look.id).not.toMatch(/free|sign-up|uniform|shader|glsl/i);
    }
  });

  it("each define scene(), move only through the loop's phase and declare no uniforms of their own but Contours'", () => {
    for (const look of LOOKS) {
      expect(look.glsl, look.id).toMatch(/vec3 scene\(vec2 p\)/);
      expect(look.glsl, look.id).not.toMatch(/\buTime\b|\buFrame\b|\biTime\b|\bu_[a-z]/);
      expect(look.glsl, look.id).toMatch(/\buPhase\b|\borbit\(/);
      const uniforms = [...look.glsl.matchAll(/uniform\s+\w+\s+(\w+)/g)].map((match) => match[1]);
      expect(uniforms, look.id).toEqual(look.id === "contours" ? ["uFrameSize", "uPrePass"] : []);
      expect(Boolean(look.prePass), look.id).toBe(look.id === "contours");
    }
  });

  it("falls back to Folio for an unknown id", () => {
    expect(lookById("thermal").id).toBe("folio");
    expect(lookById("ring").id).toBe("ring");
  });
});
