import { allSettings, defaultValues } from "../design";
import type { LayerValues } from "../presets/types";
import type { EffectEntry } from "../table";

// A layer's values as the engine draws them: every setting of its effect present and valid, so an effect never checks
// its input. A link, a saved design or an older preset can carry anything; what doesn't fit its setting takes the
// default, as his `clean` did.

const HEX = /^#[0-9a-f]{6}$/i;

export function settleValues(effect: EffectEntry, values: LayerValues): Record<string, number | string> {
  const out = defaultValues(effect);
  for (const setting of allSettings(effect)) {
    const v = values[setting.key];
    if (v === undefined) continue;
    if (setting.type === "number") {
      const n = Number(v);
      if (Number.isFinite(n)) out[setting.key] = +Math.min(setting.max, Math.max(setting.min, Math.round(n / setting.step) * setting.step)).toFixed(3);
    } else if (setting.type === "choice") {
      // a kind the engine can't draw yet draws as the default
      if (setting.options.some((o) => o.value === v && !o.unbuilt)) out[setting.key] = v;
    } else if (typeof v === "string") out[setting.key] = v.slice(0, setting.maxLength);
  }
  if (effect.colours.original && (values.colour === "image" || values.colour === effect.colours.original.custom.value)) out.colour = values.colour;
  for (const role of effect.colours.roles) if (typeof values[role.key] === "string" && HEX.test(values[role.key] as string)) out[role.key] = (values[role.key] as string).toLowerCase();
  return out;
}
