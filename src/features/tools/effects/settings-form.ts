import { builtOptions } from "./built";
import { isShown } from "./design";
import type { LayerValues } from "./presets";
import type { ChoiceOption, ChoiceSetting, EffectEntry, NumberSetting, WordSetting } from "./table";

// An effect's settings as the Adjust panel shows them, made from the effect's own description in the effects table
// and never written by hand per effect: a later effect appears with its settings as soon as its entry is switched on.

/** Past this many settings after the kind, the rest fold under Advanced. */
export const SHOWN_SETTINGS = 5;
/** A choice of up to this many options is a switch of buttons; more make a menu. */
export const SWITCH_OPTIONS = 3;

/** How a choice of `count` options shows: up to three as a switch of buttons, more as a menu. */
export const choiceControl = (count: number): "switch" | "menu" => (count <= SWITCH_OPTIONS ? "switch" : "menu");

export type SettingControl =
  | { control: "slider"; setting: NumberSetting; tip?: string }
  | { control: "switch" | "menu"; setting: ChoiceSetting; options: readonly ChoiceOption[]; tip?: string }
  | { control: "word"; setting: WordSetting; tip?: string };

export type SettingsForm = {
  /** The effect's kind, first: choosing one brings its own defaults. Null for an effect without kinds. */
  kind: SettingControl | null;
  shown: readonly SettingControl[];
  /** Past the first five, under Advanced. */
  advanced: readonly SettingControl[];
};

/** A setting's control; null for a choice with nothing to choose from among what the engine can draw. */
function controlFor(setting: NumberSetting | ChoiceSetting | WordSetting): SettingControl | null {
  if (setting.type === "number") return { control: "slider", setting, tip: setting.tip };
  if (setting.type === "word") return { control: "word", setting, tip: setting.tip };
  const options = builtOptions(setting);
  if (options.length < 2) return null;
  return { control: choiceControl(options.length), setting, options, tip: setting.tip };
}

/** The controls for a layer's effect as its values are now: settings show only for the kinds they belong to. */
export function settingsForm(effect: EffectEntry, values: LayerValues): SettingsForm {
  const controls = effect.settings.filter((setting) => isShown(setting.when, values)).map(controlFor).filter((c): c is SettingControl => c !== null);
  const kind = controls.find((c) => c.setting.key === effect.kind) ?? null;
  const rest = controls.filter((c) => c !== kind);
  return { kind, shown: rest.slice(0, SHOWN_SETTINGS), advanced: rest.slice(SHOWN_SETTINGS) };
}

const decimals = (step: number) => (step >= 1 ? 0 : Math.min(2, Math.ceil(-Math.log10(step))));

/** A slider's value as its label shows it: whole steps as integers, finer ones with up to two decimals. */
export const valueLabel = (setting: Pick<NumberSetting, "step">, value: number, unit = "") => `${value.toFixed(decimals(setting.step))}${unit}`;
