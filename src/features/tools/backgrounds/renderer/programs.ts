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
export type PassName = "tone" | "resolve" | "flip" | "blur-down" | "blur-up";

const PASSES: Record<PassName, string> = { tone: TONE, resolve: RESOLVE, flip: FLIP, "blur-down": BLUR_DOWN, "blur-up": BLUR_UP };

const switches = (targets8bit: boolean, ...more: string[]) => [...(targets8bit ? ["TARGETS_8BIT"] : []), ...more];

export const lookKey = (look: Look, variant: LookVariant) => `look:${look.id}:${variant}`;

export function lookSource(look: Look, variant: LookVariant, targets8bit: boolean) {
  const stage = variant === "pre-pass" ? ["PRE_PASS"] : variant === "with-pre-pass" ? ["USE_PRE_PASS"] : [];
  return fragment(LOOK_PRELUDE + look.glsl + LOOK_MAIN, switches(targets8bit, ...stage));
}

export const effectKey = (effect: EffectModule) => `effect:${effect.id}`;

export function effectSource(effect: EffectModule, targets8bit: boolean) {
  const [io, main] = effect.stage === "linear" ? [EFFECT_LINEAR_IO, EFFECT_LINEAR_MAIN] : [EFFECT_DISPLAY_IO, EFFECT_DISPLAY_MAIN];
  return fragment(EFFECT_PRELUDE + io + effect.glsl + main, switches(targets8bit));
}

export const passKey = (pass: PassName) => `pass:${pass}`;

export function passSource(pass: PassName, targets8bit: boolean) {
  return fragment(PASSES[pass], switches(targets8bit));
}
