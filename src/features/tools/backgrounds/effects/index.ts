import { hexToOklab } from "../../color/oklab";
import { blocks, card, drops, rain, reeds, ripple, shatter } from "./glass";
import { droste, prism, smear, vignette } from "./lens";
import { bloom, halation, motes, shade, torch } from "./light";
import { lenticular, mercury, relief, soap } from "./material";
import { dither, engrave, halftone, isolines, misprint } from "./print";
import { ascii, grain, pixel, scan } from "./screen";
import { EFFECT_IDS, type EffectGroup, type EffectId, type EffectModule, type EffectSetting } from "./types";

export type { EffectGroup, EffectId, EffectMode, EffectModule, EffectSetting, EffectSettingSpec } from "./types";
export { EFFECT_IDS } from "./types";

const BY_ID: Record<EffectId, EffectModule> = {
  drops, rain, shatter, blocks, reeds, card, ripple,
  bloom, halation, shade, motes, torch,
  mercury, soap, relief, lenticular,
  droste, prism, smear, vignette,
  engrave, misprint, isolines, halftone, dither,
  pixel, ascii, scan, grain,
};

/**
 * The 29 effects kept from Marko's Backgrounds (dd71277), each rewritten after its origin check (ticket 04), in
 * the order they stack: the linear ones (on light, before the tone pass), then the display ones (on the finished
 * picture). A design can have any of them on; the renderer runs them in this order whatever order they were
 * added in. Droste and Smear come first, so glass and lenses sit on top of them; Vignette ends the linear
 * effects and Grain the display ones.
 */
export const EFFECTS: readonly EffectModule[] = EFFECT_IDS.map((id) => BY_ID[id]);

/** The picker's groups, in the picker's order. */
export const EFFECT_GROUPS: readonly EffectGroup[] = ["Glass", "Light", "Material", "Lens", "Print", "Screen"];

/** The picker's order: by group, the most useful first in each. */
export const EFFECT_MENU: readonly EffectId[] = [
  "drops", "rain", "shatter", "blocks", "reeds", "card", "ripple",
  "bloom", "halation", "shade", "motes", "torch",
  "mercury", "soap", "relief", "lenticular",
  "droste", "prism", "smear", "vignette",
  "engrave", "misprint", "isolines", "halftone", "dither",
  "pixel", "ascii", "scan", "grain",
];

export function isEffectId(value: unknown): value is EffectId {
  return typeof value === "string" && Object.hasOwn(BY_ID, value);
}

/** The effect with this id, or undefined (an id from a newer or older link). */
export function effectById(id: string): EffectModule | undefined {
  return isEffectId(id) ? BY_ID[id] : undefined;
}

/** A palette whose colours are light on average (mean OKLab lightness above 0.7): print effects start as ink on paper. */
export function isLightPalette(colours: readonly string[]): boolean {
  return colours.length > 0 && colours.reduce((sum, colour) => sum + hexToOklab(colour)[0], 0) / colours.length > 0.7;
}

/** An effect as it comes on: its settings where they start and its first options; ASCII on a light palette as ink on paper. */
export function effectDefaults(effect: EffectModule, colours: readonly string[] = []): EffectSetting {
  const modes = effect.modes.map(() => 0);
  if (effect.id === "ascii" && isLightPalette(colours)) modes[1] = 2;
  return { id: effect.id, a: effect.a.value, b: effect.b?.value ?? 0.5, modes };
}

/** The effect as its picker tile shows it: turned up where a small picture wouldn't show it at its defaults. */
export function effectTileSetting(effect: EffectModule, colours: readonly string[] = []): EffectSetting {
  return { ...effectDefaults(effect, colours), ...effect.tile };
}

/** Whether a design changes on every frame even when its loop stands still (grain is on). */
export function changesEveryFrame(effects: readonly EffectSetting[] | undefined): boolean {
  return Boolean(effects?.some((setting) => effectById(setting.id)?.everyFrame));
}
