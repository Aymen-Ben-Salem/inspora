import { EFFECT_IDS, effectById } from "../effects";
import type { EffectSetting } from "../effects/types";
import type { BackgroundDesign } from "../renderer/design";
import { HOUSE_PRESETS } from "./house";
import type { HousePreset, Preset, WorkPreset } from "./types";
import { WORK_PRESETS } from "./works";

export type { Crop, HousePreset, HousePresetGroup, Preset, PresetDesign, WorkPreset } from "./types";
export { HOUSE_PRESETS } from "./house";
export { WORK_PRESETS } from "./works";

/** Every preset: Inspora's own, then the ones after works. Ids are unique across both. */
export const PRESETS: readonly Preset[] = [...HOUSE_PRESETS, ...WORK_PRESETS];

/** Folio: the tool opens on it. */
export const DEFAULT_PRESET: HousePreset = HOUSE_PRESETS[0];

/** The house presets the sidebar lists, in their groups' order. */
export const LISTED_HOUSE_PRESETS: readonly HousePreset[] = HOUSE_PRESETS.filter((preset) => preset.listed);

const BY_ID = new Map(PRESETS.map((preset) => [preset.id, preset]));

export function presetById(id: string | null | undefined): Preset | undefined {
  return id ? BY_ID.get(id) : undefined;
}

export function workPreset(id: string | null | undefined): WorkPreset | undefined {
  const preset = presetById(id);
  return preset?.kind === "work" ? preset : undefined;
}

/** Effects as a design holds them: each with a choice for every mode it has (the first where none is given). */
export function normaliseEffects(effects: readonly EffectSetting[] = []): EffectSetting[] {
  return effects.map((setting) => {
    const effect = effectById(setting.id);
    return { id: setting.id, a: setting.a, b: setting.b, modes: (effect?.modes ?? []).map((_, i) => setting.modes[i] ?? 0) };
  });
}

/** The design a preset gives: its settings, the mirror off. */
export function presetDesign(preset: Preset): BackgroundDesign {
  const { design } = preset;
  return {
    look: design.look,
    colours: [...design.colours],
    size: design.size,
    warp: design.warp,
    speed: design.speed,
    extra: design.extra,
    seed: design.seed,
    centre: [design.centre[0], design.centre[1]],
    mirror: [false, false],
    effects: normaliseEffects(design.effects),
  };
}

const stackIndex = (id: string) => (EFFECT_IDS as readonly string[]).indexOf(id);

/** What makes a design look as it does, for comparing two (the frame is where it's shown, not part of it). */
export function designKey(design: BackgroundDesign): string {
  const mirror = design.mirror ?? [false, false];
  return JSON.stringify([
    design.look,
    design.colours.map((c) => c.toLowerCase()),
    design.size,
    design.warp,
    design.speed,
    design.extra,
    design.seed,
    design.centre[0] + 0, // -0 and 0 are the same centre
    design.centre[1] + 0,
    Boolean(mirror[0]),
    Boolean(mirror[1]),
    normaliseEffects(design.effects)
      .sort((x, y) => stackIndex(x.id) - stackIndex(y.id))
      .map((e) => [e.id, e.a, e.b, e.modes]),
  ]);
}

/** Whether the design is the preset exactly as it comes (in any frame): then a work's preset credits "After". */
export function sameAsPreset(design: BackgroundDesign, preset: Preset): boolean {
  return designKey(design) === designKey(presetDesign(preset));
}
