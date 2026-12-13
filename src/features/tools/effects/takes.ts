import type { ArchivePalette } from "../color/palette-pool";
import { BUILT_EFFECTS, builtOptions, offeredHousePresets } from "./built";
import { readable, withPalette } from "./colours";
import { settleLayer } from "./credits";
import { mulberry32 } from "./engine/random";
import { type Blend, type Design, type Layer, DEFAULT_MASK, allSettings, isShown, newLayer, presetLayer, setValue } from "./design";
import { type EffectEntry, type Tone, effectById } from "./table";

// Variations and Remix. Both make designs from what the engine draws and the table holds, so neither can bring back
// a dropped effect, kind or setting, and both keep every value in its range. Colours they take from the palette pool
// carry the palette's credit on the layer ("Colours from"); a preset's layer they change keeps its credit only while
// the editor's credit rules say so (credits.ts). Marko's way of dealing takes (dd71277), written again here.

/** The takes' seeded random, the engine's: the same seed gives the same takes. */
export const seeded = mulberry32;
type Random = ReturnType<typeof seeded>;
const pick = <T>(random: Random, items: readonly T[]): T => items[Math.floor(random() * items.length)];
const shuffle = <T>(random: Random, items: readonly T[]): T[] => items.map((item) => [random(), item] as const).sort((a, b) => a[0] - b[0]).map(([, item]) => item);
const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));
const round = (value: number) => Number(value.toFixed(4));

/** A layer in a palette's colours, credited to it; null when the palette doesn't read on this effect. */
function inPalette(layer: Layer, palette: ArchivePalette): Layer | null {
  const effect = effectById(layer.effect);
  if (!effect) return null;
  const colours = withPalette(effect, layer.values, palette.colours);
  if (!Object.keys(colours).length) return null;
  const values = { ...layer.values, ...colours };
  return readable(effect, values) ? { ...layer, values, palette: palette.post } : null;
}

/** The first of the palettes, in a random order, that reads on the layer. */
function someReadingPalette(layer: Layer, palettes: readonly ArchivePalette[], random: Random, skip: ReadonlySet<string>): Layer | null {
  for (const palette of shuffle(random, palettes.filter((p) => !skip.has(p.post)))) {
    const coloured = inPalette(layer, palette);
    if (coloured) return coloured;
  }
  return null;
}

/** The tone keys a take may nudge where an effect has few settings of its own. */
const TONE_NUDGES = [
  { key: "contrast", min: 0.5, max: 2 },
  { key: "light", min: -0.5, max: 0.5 },
] as const;

/** A number moved within a band around where it is, kept clear of its range's ends; null when the band pins it. */
function nudge(value: number, min: number, max: number, band: number, random: Random): number | null {
  const span = max - min;
  const reach = band * span;
  const by = (0.5 + 0.5 * random()) * reach * (random() < 0.5 ? -1 : 1);
  const low = Math.min(min + 0.06 * span, value);
  const high = Math.max(max - 0.06 * span, value);
  const moved = value + by > high || value + by < low ? value - by : value + by;
  const next = clamp(moved, low, high);
  return Math.abs(next - value) >= reach / 2 ? next : null;
}

const stepTo = (value: number, min: number, step: number) => round(min + Math.round((value - min) / step) * step);

type Dealt = { forms: Map<string, number>; takes: Layer[] };

/** Whether a take is too close to the look or to an earlier take to be worth showing. */
function tooNear(effect: EffectEntry, layer: Layer, dealt: Dealt): boolean {
  return dealt.takes.some((other) => other.palette === layer.palette && allSettings(effect).every((s) => {
    if (s.type !== "number") return other.values[s.key] === layer.values[s.key];
    return Math.abs(Number(other.values[s.key]) - Number(layer.values[s.key])) < 0.1 * (s.max - s.min);
  }) && other.tone.contrast === layer.tone.contrast && other.tone.light === layer.tone.light);
}

/** One take on a layer: most try another kind or choice (the least used first), and nudge a slider or two. */
function take(base: Layer, i: number, random: Random, dealt: Dealt, palettes: readonly ArchivePalette[]): Layer {
  const effect = effectById(base.effect)!;
  const choices = allSettings(effect).filter((s) => s.type === "choice" && builtOptions(s).length > 1);
  let last = base;
  for (let attempt = 0; attempt < 12; attempt++) {
    let layer = base;
    let changedForm = false;
    const shownChoices = choices.filter((s) => isShown(s.when, layer.values));
    const numbers = () => allSettings(effect).filter((s) => s.type === "number" && isShown(s.when, layer.values));
    if (shownChoices.length && (i % 3 !== 1 || !numbers().length) && random() < 0.85) {
      const setting = shownChoices[(i + attempt) % shownChoices.length];
      if (setting.type === "choice") {
        const others = builtOptions(setting).filter((o) => o.value !== String(layer.values[setting.key]));
        const uses = (value: string) => dealt.forms.get(`${setting.key}=${value}`) ?? 0;
        const least = Math.min(...others.map((o) => uses(o.value)));
        const fewest = others.filter((o) => uses(o.value) === least);
        if (fewest.length && least < 2) {
          layer = setValue(layer, setting.key, pick(random, fewest).value);
          changedForm = true;
        }
      }
    }
    const sliders = numbers();
    const few = choices.length + sliders.length < 3;
    let tone: Tone = layer.tone;
    for (const s of shuffle(random, [...sliders, ...(sliders.length < 2 ? TONE_NUDGES : [])]).slice(0, changedForm ? 1 : 2)) {
      if ("type" in s && s.type === "number") {
        const moved = nudge(Number(layer.values[s.key] ?? s.value), s.min, s.max, 0.25, random);
        if (moved !== null) layer = setValue(layer, s.key, clamp(stepTo(moved, s.min, s.step), s.min, s.max));
      } else if (!("type" in s)) {
        const moved = nudge(tone[s.key], s.min, s.max, 0.12, random);
        if (moved !== null) tone = { ...tone, [s.key]: round(moved) };
      }
    }
    layer = { ...layer, tone };
    // takes 2 and 5 (and 3 where an effect has few settings) come in colours from the pool
    if (!effect.ownColours && (i === 1 || i === 4 || (few && i === 2))) {
      const used = new Set(dealt.takes.map((t) => t.palette).filter((p): p is string => p !== null));
      layer = someReadingPalette(layer, palettes, random, used) ?? layer;
    }
    last = layer;
    if (!tooNear(effect, layer, dealt)) break;
  }
  dealt.takes.push(last);
  for (const s of choices) if (last.values[s.key] !== base.values[s.key]) dealt.forms.set(`${s.key}=${last.values[s.key]}`, (dealt.forms.get(`${s.key}=${last.values[s.key]}`) ?? 0) + 1);
  return last;
}

/**
 * Six takes on the design: the picked layer (`layer`, else the top one) in another kind or choice, its sliders
 * nudged, two takes in colours from the pool; the other layers stay. With no layer yet, six of the house presets.
 */
export function variations(design: Design, seed: number, options: { layer?: string | null; palettes: readonly ArchivePalette[] }, count = 6): Design[] {
  const random = seeded(seed);
  if (!design.layers.length) {
    return shuffle(random, offeredHousePresets()).slice(0, count).map((effect) => ({ ...design, layers: [{ ...presetLayer({ effect }), id: `v${seed}-${effect}` }] }));
  }
  const picked = design.layers.findIndex((l) => l.id === options.layer);
  const index = picked >= 0 ? picked : design.layers.length - 1;
  const base = design.layers[index];
  const dealt: Dealt = { forms: new Map(), takes: [base] };
  return Array.from({ length: count }, (_, i) => {
    const layers = [...design.layers];
    // its palette's credit settled: a take that moves the layer off its palette no longer credits it
    layers[index] = settleLayer(take(base, i, random, dealt, options.palettes));
    return { ...design, layers };
  });
}

const REMIX_BLENDS: readonly Blend[] = ["multiply", "screen", "overlay", "soft-light"];

/** The effects Remix may start from: those with colours of their own, so a palette shows. */
const takesColours = (effect: EffectEntry) => !effect.ownColours && effect.colours.roles.length > 0;

/**
 * Remix: a new design on the same picture, frame and text. One of the house presets (an effect at its own settings) in
 * colours from a palette of the pool that reads on it (credited "Colours from"), and sometimes a second layer from
 * another category over it, blended and masked. With no public palette, the effect's own colours.
 */
export function remix(design: Design, seed: number, palettes: readonly ArchivePalette[]): Design {
  const random = seeded(seed);
  const house = offeredHousePresets().map((id) => effectById(id)!).filter(takesColours);
  const starts = house.length ? house : BUILT_EFFECTS.filter(takesColours);
  let base: Layer | null = null;
  for (const effect of shuffle(random, starts)) {
    const layer = newLayer(effect.id, `r${seed}-a`);
    base = someReadingPalette(layer, palettes, random, new Set());
    if (base || !palettes.length) {
      base ??= layer;
      break;
    }
  }
  base ??= newLayer(starts[0].id, `r${seed}-a`);
  const layers: Layer[] = [base];
  const first = effectById(base.effect)!;
  const pool = BUILT_EFFECTS.filter((e) => e.category !== first.category);
  if (random() < 0.45 && pool.length) {
    const second = newLayer(pick(random, pool).id, `r${seed}-b`);
    layers.push({
      ...second,
      blend: pick(random, REMIX_BLENDS),
      opacity: round(0.55 + random() * 0.35),
      mask: random() < 0.5 ? { ...DEFAULT_MASK, kind: "fade", fade: { ...DEFAULT_MASK.fade, angle: Math.round(random() * 8) * 45 } } : { ...DEFAULT_MASK, kind: "spot", spot: { ...DEFAULT_MASK.spot, x: round(0.3 + random() * 0.4), y: round(0.3 + random() * 0.4) } },
    });
  }
  return { ...design, layers };
}
