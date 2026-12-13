import { effectById } from "../table";
import { HOUSE_PRESETS } from "./house";
import { PRESET_NAMES } from "./names";
import type { EffectPreset } from "./types";
import { WORK_PRESETS } from "./works";

export { HOUSE_PRESETS } from "./house";
export { PRESET_NAMES } from "./names";
export type { EffectPreset, LayerValues } from "./types";
export { WORK_PRESETS } from "./works";

/** A preset's id: "house:<effect>" for a house preset, the work's slug for one after a work. */
export type PresetId = string;
export const houseId = (effect: string) => `house:${effect}`;

/** The preset an id names, as an effect with values: a house preset is its effect at its defaults. */
export function presetById(id: PresetId | null): { kind: "house"; effect: string } | ({ kind: "work" } & EffectPreset) | null {
  if (!id) return null;
  if (id.startsWith("house:")) {
    const effect = id.slice("house:".length);
    return (HOUSE_PRESETS as readonly string[]).includes(effect) && effectById(effect) ? { kind: "house", effect } : null;
  }
  const preset = WORK_PRESETS.find((p) => p.post === id);
  return preset ? { kind: "work", ...preset } : null;
}

/** A preset's own name (names.ts): only a preset after a work has one; a house preset goes by its effect's. */
export const presetName = (id: PresetId | null): string | null => (id && Object.hasOwn(PRESET_NAMES, id) ? PRESET_NAMES[id] : null);

/** Every post the presets credit, for the page to load from the catalog. */
export const PRESET_POSTS: readonly string[] = WORK_PRESETS.map((preset) => preset.post);

/** A layer as messages, saved designs and short links name it: its preset's own name when it came from one, else its effect's. */
export const layerName = (layer: { effect: string; preset?: PresetId | null }) => presetName(layer.preset ?? null) ?? effectById(layer.effect)?.name ?? layer.effect;
