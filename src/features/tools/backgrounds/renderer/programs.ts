import type { EffectModule } from "../effects/types";
import type { Look } from "../looks/types";
import {
  BLUR_DOWN, BLUR_UP, EFFECT_DISPLAY_IO, EFFECT_DISPLAY_MAIN, EFFECT_LINEAR_IO, EFFECT_LINEAR_MAIN, EFFECT_PRELUDE,
  FLIP, LOOK_MAIN, LOOK_PRELUDE, RESOLVE, TONE, fragment,
} from "./glsl";

// Every program the renderer can run, by a short key, and its fragment source. A key names exactly one source
// for a context, so programs are cached by key; the 8-bit switch is the same for every program of a context.

/** single: the look on its own. pre-pass / with-pre-pass: a look with a pre-pass draws its field, then reads it. */
export type LookVariant = "single" | "pre-pass" | "with-pre-pass";
/**
 * The display blur keeps the sRGB picture as it is; with float targets the linear blur does the same work. The
 * light blurs keep only the picture's light, in 16 bits, for effects that read nothing else (without float
 * targets only).
 */
export type PassName =
  | "tone" | "resolve" | "flip" | "blur-down" | "blur-up" | "blur-down-display" | "blur-up-display"
  | "blur-down-light" | "blur-up-light" | "blur-down-light-display" | "blur-up-light-display";

const PASSES: Record<PassName, { body: string; defines?: string[] }> = {
  tone: { body: TONE },
  resolve: { body: RESOLVE },
  flip: { body: FLIP },
  "blur-down": { body: BLUR_DOWN },
  "blur-up": { body: BLUR_UP },
  "blur-down-display": { body: BLUR_DOWN, defines: ["DISPLAY_PICTURE"] },
  "blur-up-display": { body: BLUR_UP, defines: ["DISPLAY_PICTURE"] },
  "blur-down-light": { body: BLUR_DOWN, defines: ["BLUR_LIGHT"] },
  "blur-up-light": { body: BLUR_UP, defines: ["BLUR_LIGHT"] },
  "blur-down-light-display": { body: BLUR_DOWN, defines: ["DISPLAY_PICTURE", "BLUR_LIGHT"] },
  "blur-up-light-display": { body: BLUR_UP, defines: ["DISPLAY_PICTURE", "BLUR_LIGHT"] },
};

const switches = (targets8bit: boolean, ...more: string[]) => [...(targets8bit ? ["TARGETS_8BIT"] : []), ...more];

export const lookKey = (look: Look, variant: LookVariant) => `look:${look.id}:${variant}`;

export function lookSource(look: Look, variant: LookVariant, targets8bit: boolean) {
  const stage = variant === "pre-pass" ? ["PRE_PASS"] : variant === "with-pre-pass" ? ["USE_PRE_PASS"] : [];
  return fragment(LOOK_PRELUDE + look.glsl + LOOK_MAIN, switches(targets8bit, ...stage));
}

export const effectKey = (effect: EffectModule) => `effect:${effect.id}`;

export function effectSource(effect: EffectModule, targets8bit: boolean) {
  const [io, main] = effect.stage === "linear" ? [EFFECT_LINEAR_IO, EFFECT_LINEAR_MAIN] : [EFFECT_DISPLAY_IO, EFFECT_DISPLAY_MAIN];
  // without float targets, an effect that reads only the blur's light gets it in 16 bits (blurPasses in the renderer)
  return fragment(EFFECT_PRELUDE + io + effect.glsl + main, switches(targets8bit, ...(targets8bit && effect.blur?.light ? ["BLUR_LIGHT"] : [])));
}

export const passKey = (pass: PassName) => `pass:${pass}`;

export function passSource(pass: PassName, targets8bit: boolean) {
  return fragment(PASSES[pass].body, switches(targets8bit, ...(PASSES[pass].defines ?? [])));
}
