/**
 * An effect module (ticket 04 builds the 29). The renderer runs the effects a design has on, one pass each, in
 * the fixed order of the effects list, whatever order they were added in.
 */
export type EffectModule = {
  id: string;
  name: string;
  /**
   * linear: works on linear light, before the tone pass (glass, light, material and lens effects).
   * display: works on the finished sRGB picture, after it (print and screen effects).
   */
  stage: "linear" | "display";
  /**
   * Asks for a blurred copy of its input (uBlur): a soft threshold (0 keeps everything) and how far the blur
   * reaches at its second setting's 0 and 1.
   */
  blur?: { threshold: number; radius: readonly [atZero: number, atOne: number] };
  /** GLSL defining `vec3 fx(vec2 uv)`; it reads the picture with source(uv) and the blur with blurred(uv). */
  glsl: string;
};

/** An effect as a design has it on: its two settings (0..1) and its mode choices. */
export type EffectSetting = { id: string; a: number; b: number; modes: readonly number[] };
