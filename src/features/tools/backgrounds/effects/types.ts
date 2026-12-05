/** The 29 effects, in the order they stack (see the effects list). Links and saved designs store an effect by its id. */
export const EFFECT_IDS = [
  // linear light, before the tone pass
  "droste", "smear", "reeds", "ripple", "card", "bloom", "prism", "drops", "motes", "soap", "mercury", "shade",
  "shatter", "halation", "rain", "blocks", "vignette",
  // the finished sRGB picture, after it
  "pixel", "halftone", "dither", "ascii", "engrave", "torch", "isolines", "misprint", "lenticular", "scan", "relief",
  "grain",
] as const;

export type EffectId = (typeof EFFECT_IDS)[number];

export type EffectGroup = "Glass" | "Light" | "Material" | "Lens" | "Print" | "Screen";

/** One of an effect's two settings: its label and where it starts, 0..1. */
export type EffectSettingSpec = { label: string; value: number };

/** A mode: a choice between a few named options. The shader gets the option's index. */
export type EffectMode = { label: string; options: readonly string[] };

/**
 * An effect module. The renderer runs the effects a design has on, one pass each, in the fixed order of the
 * effects list, whatever order they were added in.
 */
export type EffectModule = {
  /** An EffectId for the 29; tests pass modules of their own. */
  id: string;
  name: string;
  group: EffectGroup;
  /**
   * linear: works on linear light, before the tone pass (glass, light, material and lens effects).
   * display: works on the finished sRGB picture, after it, at the picture's final size (print and screen).
   */
  stage: "linear" | "display";
  /** Its settings. Without a second one the shader gets 0.5 for it. */
  a: EffectSettingSpec;
  b: EffectSettingSpec | null;
  /** Up to two modes; the shader reads the first in uModes.x, the second in uModes.y. */
  modes: readonly EffectMode[];
  /**
   * Asks for a blurred copy of its input (uBlur): a soft threshold (0 keeps everything), how far the blur
   * reaches at its second setting's 0 and 1, and, when only one option of a mode reads it, that option. `light`:
   * it reads only the copy's light, as a height or contour field (through luma() or brightness()), so without
   * float targets the blur keeps the light alone, in 16 bits: in 8, its slopes and contours turn to noise or steps.
   */
  blur?: { threshold: number; radius: readonly [atZero: number, atOne: number]; onlyWith?: { mode: number; option: number }; light?: true };
  /** A texture effect (cells, dots, lines): its picker tile shows a patch of the frame magnified, so it reads. */
  loupe?: boolean;
  /** Settings its picker tile uses instead of the defaults: a quiet effect wouldn't show on a small picture. */
  tile?: { a?: number; b?: number };
  /** Reads the glyph atlas (ASCII): uGlyphs, uGlyphCount and uCell, drawn for its cell size. */
  glyphs?: boolean;
  /** Changes on every frame, not only along the loop (grain): a still design keeps drawing while it's on. */
  everyFrame?: boolean;
  /**
   * GLSL defining `vec3 fx(vec2 uv)`: it reads the picture with source(uv) and the blur with blurred(uv). Motion
   * runs on whole-number frequencies of uPhase, so a whole loop ends where it started.
   */
  glsl: string;
};

/** An effect as a design has it on: its two settings (0..1) and its mode choices. */
export type EffectSetting = { id: string; a: number; b: number; modes: readonly number[] };
