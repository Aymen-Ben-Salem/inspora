import type { ArchivePalette } from "@/features/tools/color/archive-palettes";
import { type Blend, type Design, type Layer, DEFAULT_MASK, allSettings, isShown, presetLayer, setValue } from "@/features/tools/effects/design";
import { BUILT_EFFECTS, builtOptions, offeredHousePresets, offeredWorkPresets } from "@/features/tools/effects/built";
import { HOUSE_PRESETS, type PresetId, houseId, presetById } from "@/features/tools/effects/presets";
import { effectById } from "@/features/tools/effects/table";
import { assignRoles, shownRoles } from "./colours-panel";

// Variations and Remix for the mockup. Ticket 13 settles how they really choose; these keep every value in range and
// use only what the engine draws, so whatever they make is a design the tool can hold and show.

/** A small seeded random (mulberry32): the same seed gives the same takes. */
export function seeded(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
type Random = ReturnType<typeof seeded>;
const pick = <T>(random: Random, items: readonly T[]): T => items[Math.floor(random() * items.length)];
const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));

/** One layer's settings moved a little: numbers within a fifth of their range, sometimes another choice or kind. */
function varyLayer(layer: Layer, random: Random, amount: number): Layer {
  const effect = effectById(layer.effect);
  if (!effect) return layer;
  let next = layer;
  for (const setting of allSettings(effect)) {
    if (!isShown(setting.when, next.values)) continue;
    if (setting.type === "number") {
      const span = setting.max - setting.min;
      const moved = Number(next.values[setting.key] ?? setting.value) + (random() - 0.5) * span * amount;
      const stepped = Math.round((clamp(moved, setting.min, setting.max) - setting.min) / setting.step) * setting.step + setting.min;
      next = setValue(next, setting.key, Number(clamp(stepped, setting.min, setting.max).toFixed(4)));
    } else if (setting.type === "choice" && setting.options.length > 1 && random() < (setting.key === effect.kind ? 0.2 : 0.3)) {
      const others = builtOptions(setting).filter((o) => o.value !== String(next.values[setting.key]));
      if (others.length) next = setValue(next, setting.key, pick(random, others).value);
    }
  }
  const tone = { ...next.tone, contrast: clamp(next.tone.contrast + (random() - 0.5) * 0.3, 0.5, 2), light: clamp(next.tone.light + (random() - 0.5) * 0.2, -0.5, 0.5) };
  return { ...next, tone: { ...tone, contrast: Number(tone.contrast.toFixed(2)), light: Number(tone.light.toFixed(2)) } };
}

/** Six takes on the design: its layers' settings moved; with no layer yet, six of the house presets. */
export function variations(design: Design, seed: number, count = 6): Design[] {
  const random = seeded(seed);
  if (!design.layers.length) {
    const effects = offeredHousePresets().sort(() => random() - 0.5).slice(0, count);
    return effects.map((effect) => ({ ...design, layers: [{ ...presetLayer({ effect }), id: `v${seed}-${effect}` }] }));
  }
  return Array.from({ length: count }, (_, i) => ({
    ...design,
    layers: design.layers.map((layer) => ({ ...varyLayer(layer, random, 0.25 + (i % 3) * 0.12), id: `${layer.id}-v${seed}-${i}` })),
  }));
}

const REMIX_BLENDS: readonly Blend[] = ["multiply", "screen", "overlay", "soft-light"];

/**
 * A new design on the same picture, frame and text: a preset (Inspora's own or one after a public work),
 * sometimes a second layer in another category, masked and blended, and sometimes a palette from a work.
 */
export function remix(design: Design, seed: number, presets: readonly PresetId[], palettes: readonly ArchivePalette[]): Design {
  const random = seeded(seed);
  const presetId = pick(random, presets.length ? presets : HOUSE_PRESETS.map(houseId));
  const preset = presetById(presetId);
  let base = preset ? presetLayer(preset) : presetLayer({ effect: "halftone" });
  let palette: string | null = null;
  const effect = effectById(base.effect)!;
  const roles = shownRoles(effect, base);
  if (palettes.length && roles.length && !effect.ownColours && random() < 0.5) {
    const chosen = pick(random, palettes);
    base = { ...base, values: { ...base.values, ...assignRoles(roles, chosen.colours), ...(effect.colours.original ? { colour: effect.colours.original.custom.value } : {}) } };
    palette = chosen.post;
  }
  const layers: Layer[] = [base];
  const otherCategories = BUILT_EFFECTS.filter((e) => e.category !== effect.category);
  const pool = otherCategories.length ? otherCategories : BUILT_EFFECTS.filter((e) => e.id !== effect.id);
  if (random() < 0.45 && pool.length) {
    const second = presetLayer({ effect: pick(random, pool).id });
    layers.push({
      ...second,
      blend: pick(random, REMIX_BLENDS),
      opacity: Number((0.55 + random() * 0.35).toFixed(2)),
      mask: random() < 0.5 ? { ...DEFAULT_MASK, kind: "fade", fade: { ...DEFAULT_MASK.fade, angle: Math.round(random() * 8) * 45 } } : { ...DEFAULT_MASK, kind: "spot", spot: { ...DEFAULT_MASK.spot, x: 0.3 + random() * 0.4, y: 0.3 + random() * 0.4 } },
    });
  }
  // the preset's layer carries its credit (see presetLayer)
  return { ...design, layers, origin: { palette } };
}

/** Every preset Remix may start from: Inspora's own and those after public works. */
export const remixPresets = (works: Readonly<Record<string, unknown>>): PresetId[] => [
  ...offeredHousePresets().map(houseId),
  ...offeredWorkPresets(works).map((p) => p.post),
];
