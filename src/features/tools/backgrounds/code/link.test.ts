import { describe, expect, it } from "vitest";
import { ARCHIVE_PALETTES } from "../../color/archive-palettes";
import { MORE_PALETTES } from "../../color/more-palettes";
import { PALETTE_POOL } from "../../color/palette-pool";
import { EFFECT_IDS, EFFECTS, effectById } from "../effects";
import type { EffectSetting } from "../effects/types";
import { PLACEMENTS, RATIO_FRAMES, type Frame } from "../frames";
import { LOOK_IDS } from "../looks/types";
import { PRESETS, presetById, presetDesign } from "../presets";
import { codeFromHash } from "../../code/base64url";
import { LINK_VERSION, MAX_CODE_LENGTH, decodeDesign, encodeDesign, type LinkDesign } from "./link";
import { CUSTOM_FRAME_CODE, EFFECT_CODES, FRAME_CODES, LOOK_CODES, PALETTE_CODES, PRESET_CODES } from "./tables";

// The tables as version 1 shipped them. Links store these numbers, so the tables may only grow: each must still
// start with exactly this list.
const SHIPPED = {
  looks: ["folio", "wash", "frost", "beam", "dune", "haze", "caustics", "blinds", "mesh", "silk", "satin", "aurora", "orb", "horizon", "chrome", "ribbons", "halo", "ring", "swirl", "flame", "contours", "liquid", "eclipse", "rays", "drift", "edge", "bokeh"],
  effects: ["droste", "smear", "reeds", "ripple", "card", "bloom", "prism", "drops", "motes", "soap", "mercury", "shade", "shatter", "halation", "rain", "blocks", "vignette", "pixel", "halftone", "dither", "ascii", "engrave", "torch", "isolines", "misprint", "lenticular", "scan", "relief", "grain"],
  presets: [
    "folio", "reading-room", "blue-hour-paper", "morning-wash", "sea-glass", "window-seat", "cold-room", "studio-light", "late-gallery", "dune-noon", "ash-dune", "paper-halo", "quiet-satin", "soft-mesh", "ink-satin", "night-print", "copper", "molten-gold", "night-steel", "clear-glass", "sage-glass", "eclipse", "emerald-crescent", "first-light", "paper-eclipse", "starburst", "light-leak", "teal-void", "paper-rays", "petal-haze", "tea-haze", "ember-haze", "mist-haze", "wild-bloom", "paper-storm", "cherry-soda", "voltage", "night-drive", "prism-field", "sour-lime", "tangerine", "dusk-veil", "tide-pool", "ice-shelf", "late-sun", "charcoal", "pink-pulse", "furnace", "violet-glow", "ultraviolet", "agent-glow", "city-lights", "pool-light", "afternoon",
    "shader-dial", "7-8", "fluid-illumination", "2-3", "morph-shap", "moving-mountains", "eleven-v4", "voice-model", "black-hole-mp4", "lookaway-ios", "6-3", "ai-prompt-bar", "3d-gradient-cards", "soft-glass-workspace-picker", "dither-cards", "data-security-ui", "1-31", "glass-circle-with-a-gradient", "daydream-studio", "onboarding-flow", "1-14", "experimental-visual-cards", "soft-fluid-systems", "blurry-pioneer-interfaces", "grok-bot-can-talk-now", "3-6", "travel-app", "1-40", "iquid-metal", "elemental-cards", "look-away-preview", "mobile-gradient", "maple-research-cards", "agent-cards",
  ],
  palettes: ["7-8", "fluid-illumination", "2-3", "mesh-gradients", "morph-shap", "1-43", "3d-gradient-cards", "soft-fluid-systems", "eleven-v4", "voice-model", "maple-research-cards", "mobile-gradient", "ui-cards", "experimental-visual-cards", "ai-prompt-bar", "1-15", "composer-mockup", "daydream-studio", "lookaway-ios", "grok-bot-can-talk-now", "data-security-ui", "look-away-preview", "elemental-cards"],
  frames: ["fill", "16:9", "4:3", "1:1", "4:5", "9:16", "hero", "card", "phone", "xhead", "signin", "desktop"],
};

const base64 = (bytes: readonly number[]) => Buffer.from(bytes).toString("base64url");
const bytesOf = (code: string) => [...Buffer.from(code, "base64url")];

/** A seeded random, so a failing case can be found again. */
function seeded(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function linkFromPreset(id: string, frame: Frame = "fill", mirror: [boolean, boolean] = [false, false]): LinkDesign {
  const preset = presetById(id)!;
  const design = presetDesign(preset);
  return {
    look: design.look,
    colours: [...design.colours],
    size: design.size,
    warp: design.warp,
    speed: design.speed,
    extra: design.extra,
    seed: design.seed,
    centre: [design.centre[0], design.centre[1]],
    mirror,
    effects: (design.effects ?? []).map((e) => ({ ...e, modes: [...e.modes] })),
    frame,
    origin: { preset: preset.id, palette: null },
  };
}

/** Any design on the link's grid: what the editor can make. */
function randomDesign(random: () => number): LinkDesign {
  const int = (n: number) => Math.floor(random() * n);
  const grid = (min: number, steps: number) => (Math.round(min * 100) + int(steps + 1)) / 100;
  const colours = Array.from({ length: 2 + int(5) }, () => "#" + Array.from({ length: 3 }, () => int(256).toString(16).padStart(2, "0")).join(""));
  const effects: EffectSetting[] = EFFECTS.filter(() => random() < 0.15).map((effect) => ({
    id: effect.id,
    a: grid(0, 100),
    b: grid(0, 100),
    modes: effect.modes.map((mode) => int(mode.options.length)),
  }));
  const frames: Frame[] = [...RATIO_FRAMES, ...PLACEMENTS, "1600:900", "64:512", "8192:1024"];
  return {
    look: LOOK_IDS[int(LOOK_IDS.length)],
    colours,
    size: grid(0.5, 150),
    warp: grid(0, 100),
    speed: grid(0, 200),
    extra: grid(0, 100),
    seed: int(256),
    centre: [(int(2001) - 1000) / 1000, (int(2001) - 1000) / 1000],
    mirror: [random() < 0.5, random() < 0.5],
    effects,
    frame: frames[int(frames.length)],
    origin: { preset: null, palette: null },
  };
}

/** A valid version-1 code's bytes, to break one field at a time. */
const folioBytes = () => bytesOf(encodeDesign(linkFromPreset("folio")));
// Folio's bytes: 0 version, 1 look, 2 flags, 3 frame, 4 preset, 5 palette, 6–10 size … seed, 11–14 centre,
// 15 colour count (4), 16–27 colours, 28 effect count (1), 29–32 grain.
const AT = { look: 1, flags: 2, frame: 3, preset: 4, palette: 5, size: 6, warp: 7, speed: 8, extra: 9, seed: 10, centreX: 11, centreY: 13, colours: 15, effects: 28 };
const withByte = (bytes: number[], index: number, value: number) => bytes.map((b, i) => (i === index ? value : b));

describe("link tables", () => {
  it("only ever grow: each still starts with the list version 1 shipped", () => {
    expect(LOOK_CODES.slice(0, SHIPPED.looks.length)).toEqual(SHIPPED.looks);
    expect(EFFECT_CODES.slice(0, SHIPPED.effects.length)).toEqual(SHIPPED.effects);
    expect(PRESET_CODES.slice(0, SHIPPED.presets.length)).toEqual(SHIPPED.presets);
    expect(PALETTE_CODES.slice(0, SHIPPED.palettes.length)).toEqual(SHIPPED.palettes);
    expect(FRAME_CODES.slice(0, SHIPPED.frames.length)).toEqual(SHIPPED.frames);
  });

  it("name every look, effect, preset, palette and frame once, within their byte", () => {
    for (const table of [LOOK_CODES, EFFECT_CODES, PRESET_CODES, PALETTE_CODES, FRAME_CODES]) expect(new Set<string>(table).size).toBe(table.length);
    expect([...LOOK_CODES].sort()).toEqual([...LOOK_IDS].sort());
    expect([...EFFECT_CODES].sort()).toEqual([...EFFECT_IDS].sort());
    expect([...PRESET_CODES].sort()).toEqual(PRESETS.map((p) => p.id).sort());
    expect([...PALETTE_CODES].sort()).toEqual(PALETTE_POOL.map((p) => p.post).sort());
    expect([...FRAME_CODES].sort()).toEqual([...RATIO_FRAMES, ...PLACEMENTS].sort());
    expect(PRESET_CODES.length).toBeLessThan(255);
    expect(PALETTE_CODES.length).toBeLessThan(255);
    expect(FRAME_CODES.length).toBeLessThan(CUSTOM_FRAME_CODE);
  });
});

describe("long-link code", () => {
  it("brings back every preset exactly, in every frame, mirrored or not", () => {
    const frames: Frame[] = [...RATIO_FRAMES, ...PLACEMENTS, "1600:900", "900:7200"];
    for (const [i, preset] of PRESETS.entries()) {
      const frame = frames[i % frames.length];
      const mirror: [boolean, boolean] = [i % 2 === 1, i % 3 === 1];
      const design = linkFromPreset(preset.id, frame, mirror);
      expect(decodeDesign(encodeDesign(design)), preset.id).toEqual(design);
    }
  });

  it("brings back any design the editor can make", () => {
    const random = seeded(6);
    for (let i = 0; i < 2000; i++) {
      const design = randomDesign(random);
      const code = encodeDesign(design);
      expect(code).toMatch(/^[A-Za-z0-9_-]+$/);
      expect(code.length).toBeLessThanOrEqual(MAX_CODE_LENGTH);
      expect(decodeDesign(code)).toEqual(design);
    }
  });

  it("keeps a palette's credit while every colour is the palette's, and a preset's while its look or colours stay", () => {
    const palette = ARCHIVE_PALETTES[3];
    const design: LinkDesign = { ...linkFromPreset("night-drive"), colours: [...palette.colours].reverse(), origin: { preset: "night-drive", palette: palette.post } };
    expect(decodeDesign(encodeDesign(design))?.origin).toEqual({ preset: "night-drive", palette: palette.post });
  });

  it("keeps the credit of a palette from the pool past Backgrounds' first 23", () => {
    const palette = MORE_PALETTES.find((p) => p.colours.length >= 4)!;
    const design: LinkDesign = { ...linkFromPreset("night-drive"), colours: [...palette.colours], origin: { preset: null, palette: palette.post } };
    expect(decodeDesign(encodeDesign(design))?.origin.palette).toBe(palette.post);
  });

  it("drops a credit the design doesn't earn, so a link can't claim one", () => {
    const design = linkFromPreset("folio");
    // a work's preset whose look and colours aren't in the design, and a palette whose colours aren't
    const forged = encodeDesign({ ...design, origin: { preset: "shader-dial", palette: "7-8" } });
    expect(decodeDesign(forged)?.origin).toEqual({ preset: null, palette: null });
  });

  it("opens a design whose preset or palette this version doesn't know, without the credit", () => {
    const bytes = withByte(withByte(folioBytes(), AT.preset, 250), AT.palette, 250);
    const design = decodeDesign(base64(bytes));
    expect(design?.look).toBe("folio");
    expect(design?.origin).toEqual({ preset: null, palette: null });
  });

  it("puts settings on the link's grid and inside their bounds", () => {
    const design = { ...linkFromPreset("folio"), size: 3, warp: -1, speed: 0.123, extra: Number.NaN, seed: 999, centre: [0.12345, -4] as [number, number] };
    const decoded = decodeDesign(encodeDesign(design));
    expect(decoded).toMatchObject({ size: 2, warp: 0, speed: 0.12, extra: 0, seed: 255, centre: [0.123, -1] });
  });

  it("is short: a preset with one effect is under 60 characters, and the longest design is 207", () => {
    expect(encodeDesign(linkFromPreset("folio")).length).toBeLessThan(60);
    const longest: LinkDesign = {
      ...linkFromPreset("folio", "8192:1024"),
      colours: Array.from({ length: 6 }, () => "#123456"),
      effects: EFFECTS.map((effect) => ({ id: effect.id, a: 1, b: 1, modes: effect.modes.map(() => 0) })),
    };
    expect(encodeDesign(longest)).toHaveLength(207);
    expect(decodeDesign(encodeDesign(longest))).toEqual(longest);
  });
});

describe("long-link code: versions", () => {
  it("writes the current version first", () => {
    expect(LINK_VERSION).toBe(1);
    expect(folioBytes()[0]).toBe(LINK_VERSION);
  });

  it("refuses a version it doesn't know, never reading it as this one", () => {
    for (const version of [0, 2, 3, 127, 255]) expect(decodeDesign(base64(withByte(folioBytes(), 0, version)))).toBeNull();
  });
});

describe("long-link code: hostile input", () => {
  it("refuses what isn't a code", () => {
    for (const code of ["", " ", "=", "AQ==", "AQ", "A", "A!B", "a b", "%41%42", "<script>", "ÀÁ", "😀😀", "x".repeat(MAX_CODE_LENGTH + 1)]) {
      expect(decodeDesign(code), JSON.stringify(code)).toBeNull();
    }
    expect(decodeDesign(undefined as unknown as string)).toBeNull();
  });

  it("refuses a code with anything in its unused bits, so each design has one code", () => {
    const code = encodeDesign(linkFromPreset("folio", "1600:900")); // 37 bytes: the last letter has 4 bits to spare
    expect(code.length % 4).toBe(2);
    expect(decodeDesign(code)).not.toBeNull();
    const letters = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
    const dirty = code.slice(0, -1) + letters[letters.indexOf(code.at(-1)!) | 1];
    expect(Buffer.from(dirty, "base64url").equals(Buffer.from(code, "base64url"))).toBe(true); // a lenient reader sees the same bytes
    expect(decodeDesign(dirty)).toBeNull();
  });

  it("refuses every cut-short code and any code with bytes after the design", () => {
    const bytes = bytesOf(encodeDesign(linkFromPreset("cherry-soda", "1600:900", [true, false])));
    for (let length = 1; length < bytes.length; length++) expect(decodeDesign(base64(bytes.slice(0, length))), `${length} bytes`).toBeNull();
    expect(decodeDesign(base64([...bytes, 0]))).toBeNull();
    expect(decodeDesign(base64([...bytes, 255, 255]))).toBeNull();
  });

  it("refuses each field out of its bounds", () => {
    const bad: [string, number, number][] = [
      ["look", AT.look, LOOK_CODES.length],
      ["flags", AT.flags, 4],
      ["frame", AT.frame, FRAME_CODES.length],
      ["frame", AT.frame, 200],
      ["size", AT.size, 151],
      ["warp", AT.warp, 101],
      ["speed", AT.speed, 201],
      ["extra", AT.extra, 101],
      ["centre x", AT.centreX, 0x07], // 0x07d1 = 2001
      ["colour count", AT.colours, 1],
      ["colour count", AT.colours, 7],
    ];
    for (const [name, index, value] of bad) {
      let bytes = withByte(folioBytes(), index, value);
      if (name === "centre x") bytes = withByte(bytes, index + 1, 0xd1);
      expect(decodeDesign(base64(bytes)), name).toBeNull();
    }
  });

  it("refuses effects that don't exist, repeat, or set a mode they don't have", () => {
    const at = AT.effects;
    const grain = folioBytes(); // one effect: grain, with one mode (Tint: Mono or Colour)
    expect(effectById("grain")!.modes.map((mode) => mode.options.length)).toEqual([2]);
    expect(decodeDesign(base64(withByte(grain, at, 2)))).toBeNull(); // says two, holds one
    expect(decodeDesign(base64(withByte(grain, at, EFFECT_CODES.length + 1)))).toBeNull();
    expect(decodeDesign(base64(withByte(grain, at + 1, EFFECT_CODES.length)))).toBeNull(); // no such effect
    expect(decodeDesign(base64(withByte(grain, at + 2, 101)))).toBeNull(); // first setting over 1
    expect(decodeDesign(base64(withByte(grain, at + 3, 101)))).toBeNull(); // second setting over 1
    expect(decodeDesign(base64(withByte(grain, at + 4, 1)))?.effects[0].modes).toEqual([1]); // Colour
    expect(decodeDesign(base64(withByte(grain, at + 4, 2)))).toBeNull(); // no third Tint
    expect(decodeDesign(base64(withByte(grain, at + 4, 1 << 4)))).toBeNull(); // a second mode grain doesn't have
    const twice = [...grain.slice(0, at), 2, ...grain.slice(at + 1), ...grain.slice(at + 1)];
    expect(decodeDesign(base64(twice))).toBeNull(); // grain twice

    const ascii = effectById("ascii")!;
    const withAscii = bytesOf(encodeDesign({ ...linkFromPreset("folio"), effects: [{ id: "ascii", a: 0.5, b: 0.5, modes: ascii.modes.map(() => 0) }] }));
    const last = withAscii.length - 1;
    expect(decodeDesign(base64(withByte(withAscii, last, ascii.modes[0].options.length)))).toBeNull();
    expect(decodeDesign(base64(withByte(withAscii, last, ascii.modes[1].options.length << 4)))).toBeNull();
    expect(decodeDesign(base64(withByte(withAscii, last, (ascii.modes[1].options.length - 1) << 4)))).not.toBeNull();
  });

  it("refuses a custom size out of its bounds", () => {
    const custom = (width: number, height: number) => {
      const bytes = withByte(folioBytes(), AT.frame, CUSTOM_FRAME_CODE);
      return base64([...bytes, width >> 8, width & 255, height >> 8, height & 255]);
    };
    expect(decodeDesign(custom(1600, 900))?.frame).toBe("1600:900");
    expect(decodeDesign(custom(63, 900))).toBeNull();
    expect(decodeDesign(custom(8193, 1200))).toBeNull();
    expect(decodeDesign(custom(4096, 500))).toBeNull(); // over 8:1
    expect(decodeDesign(custom(0, 0))).toBeNull();
    expect(decodeDesign(base64(withByte(folioBytes(), AT.frame, CUSTOM_FRAME_CODE)))).toBeNull(); // no size after it
  });

  // 20,000 codes take under a second alone, but several times that while other work shares the machine (a
  // typecheck, other suites running), so the time limit leaves room for it.
  it("never throws on random bytes, and anything it reads is a design inside every bound", () => {
    const random = seeded(9);
    let read = 0;
    for (let i = 0; i < 20000; i++) {
      // half start as a real code with a few bytes changed, half are noise of any length
      const bytes =
        i % 2
          ? folioBytes().map((b) => (random() < 0.08 ? Math.floor(random() * 256) : b))
          : Array.from({ length: Math.floor(random() * 80) }, () => Math.floor(random() * 256));
      const design = decodeDesign(base64(bytes));
      if (!design) continue;
      read++;
      expect(LOOK_IDS).toContain(design.look);
      expect(design.colours.length).toBeGreaterThanOrEqual(2);
      expect(design.colours.length).toBeLessThanOrEqual(6);
      for (const colour of design.colours) expect(colour).toMatch(/^#[0-9a-f]{6}$/);
      expect(design.size).toBeGreaterThanOrEqual(0.5);
      expect(design.size).toBeLessThanOrEqual(2);
      expect(design.speed).toBeLessThanOrEqual(2);
      for (const value of [design.warp, design.extra, ...design.centre.map(Math.abs)]) expect(value).toBeLessThanOrEqual(1);
      for (const effect of design.effects) {
        const known = effectById(effect.id)!;
        expect(effect.modes).toHaveLength(known.modes.length);
        effect.modes.forEach((choice, m) => expect(choice).toBeLessThan(known.modes[m].options.length));
      }
      expect(encodeDesign(design).length).toBeGreaterThan(0);
    }
    expect(read).toBeGreaterThan(100); // the changed real codes do get read
  }, 30_000);
});

describe("codeFromHash", () => {
  it("takes the code after the last #", () => {
    expect(codeFromHash("#AQAB")).toBe("AQAB");
    expect(codeFromHash("#old#AQAB")).toBe("AQAB"); // Next can repeat a kept page's hash
    expect(codeFromHash("")).toBeNull();
    expect(codeFromHash("#")).toBeNull();
  });
});
