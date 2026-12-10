import { allSettings } from "./design";
import { HOUSE_PRESETS, type LayerValues, WORK_PRESETS } from "./presets";
import { type ChoiceSetting, EFFECTS, type EffectEntry, effectById } from "./table";

// What the editor offers: only what the engine can draw. Each effect, kind and preset appears as the ticket that
// builds it takes its `unbuilt` mark off in the effects table, with no more work on the editor.

/** The effects the engine can draw, in the table's order. */
export const BUILT_EFFECTS = EFFECTS.filter((effect) => !effect.unbuilt);

/** An effect by its id, when the engine can draw it. */
export function builtEffect(id: string): EffectEntry | undefined {
  const effect = effectById(id);
  return effect && !effect.unbuilt ? effect : undefined;
}

/** A choice's options the engine can draw: a kind that isn't built yet stays out until its ticket. */
export const builtOptions = (setting: ChoiceSetting) => setting.options.filter((option) => !option.unbuilt);

/** Whether the engine can draw this effect with these values: the effect built, and none of its choices a kind that isn't yet. */
export function drawable(effect: EffectEntry | undefined, values: LayerValues = {}): boolean {
  if (!effect || effect.unbuilt) return false;
  return allSettings(effect).every((setting) => setting.type !== "choice" || !setting.options.some((option) => option.unbuilt && option.value === String(values[setting.key] ?? setting.value)));
}

/** The same, for an effect by its id. */
export const canDraw = (effectId: string, values: LayerValues = {}) => drawable(effectById(effectId), values);

/** Inspora's own presets the editor offers: those on an effect the engine draws. */
export const offeredHousePresets = () => HOUSE_PRESETS.filter((effect) => canDraw(effect));

/** The presets after works the editor offers: their work public now (the catalog says), and drawn by the engine. */
export const offeredWorkPresets = (works: Readonly<Record<string, unknown>>) => WORK_PRESETS.filter((preset) => Boolean(works[preset.post]) && canDraw(preset.effect, preset.values));
