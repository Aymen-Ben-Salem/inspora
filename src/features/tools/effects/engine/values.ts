import { allSettings, readValues } from "../design";
import type { LayerValues } from "../presets/types";
import type { EffectEntry, Tone } from "../table";
import { layerColours } from "./colour";
import type { EffectInput } from "./effect";
import type { PostTone } from "./gpu/tone";

// A layer as the engine draws it, so an effect never checks its input. Its values are read as every design's are
// (each setting present and valid, design.ts), then each number put on its slider's steps, and a kind the engine
// can't draw yet drawn as the default.

/** A layer whose effect has no seed setting draws with this one: every effect's seed starts at 7. */
export const DEFAULT_SEED = 7;

export function settleValues(effect: EffectEntry, values: LayerValues): Record<string, number | string> {
  const out = readValues(effect, values);
  for (const setting of allSettings(effect)) {
    const v = out[setting.key];
    if (setting.type === "number") out[setting.key] = +Math.min(setting.max, Math.max(setting.min, Math.round(Number(v) / setting.step) * setting.step)).toFixed(3);
    else if (setting.type === "choice" && setting.options.some((o) => o.value === v && o.unbuilt)) out[setting.key] = setting.value;
  }
  return out;
}

/** What a layer's effect is given (settled values, colours, the tone it takes itself, seed) and its tone pass after. */
export type LayerLook = Pick<EffectInput, "values" | "colours" | "tone" | "seed"> & { readonly post: PostTone };

export function settleLayer(effect: EffectEntry, layer: { readonly values: LayerValues; readonly tone: Tone }): LayerLook {
  const values = settleValues(effect, layer.values), t = layer.tone;
  return {
    values,
    colours: layerColours(effect, values),
    tone: { contrast: t.contrast, light: t.light, invert: t.invert && effect.invert },
    post: { glow: t.glow, chroma: t.chroma, vignette: t.vignette, grain: t.grain },
    seed: typeof values.seed === "number" ? values.seed : DEFAULT_SEED,
  };
}
