import { poolPalette, type ArchivePalette } from "../color/palette-pool";
import { coloursAllFrom, sameColourSet } from "../color/palette";
import { type Credit as WorkCredit, creditTo } from "../credits/credit";
import type { Works } from "../credits/works";
import { colourKeys, layerColours, takesPictureColours } from "./colours";
import { type Design, type Layer, allSettings, presetLayer, sameData, usesPictureColours } from "./design";
import { presetById } from "./presets";
import { effectById } from "./table";

// Who an Image Effects design credits, through the shared credit core. Each layer names where it came from: the preset
// after a work it was made from (which also names the layer, in the sidebar and in Adjust), and the pool palette its
// colours were taken from. Each layer is judged on its own, so a design with two presets credits both. Backgrounds'
// rules (dd71277), layer by layer:
//   After         a preset after a work, its layer exactly as the preset left it;
//   Started from  that preset, changed, while its layer keeps the preset's look (its effect's settings and tone) or
//                 its colours (in any order); a preset with no colours of its own (an effect with no colour roles, or
//                 the picture's Original colours) keeps it only while its look is the preset's;
//   Colours from  a palette taken from a work, while every colour the layer shows is one of the palette's.
// A credit lasts only while the look or the colours are still the work's. A preset's is judged as the layer is now, so
// the layer keeps its preset's name; a palette's is gone for good once the layer leaves it (settleLayer, after every
// change): taking the same colours again by hand doesn't bring it back; Undo does.

export type CreditKind = "After" | "Started from" | "Colours from";

export type Credit = WorkCredit<CreditKind>;

/** The settings that make a layer's look: everything but its colours. */
const lookKeys = (layer: Layer) => {
  const effect = effectById(layer.effect);
  if (!effect) return [];
  const colours = colourKeys(effect);
  return allSettings(effect).map((s) => s.key).filter((key) => !colours.has(key));
};

/** Whether two layers on one effect have the same look: their settings but the colours, and their tone. */
function sameLook(a: Layer, b: Layer): boolean {
  return a.effect === b.effect && lookKeys(a).every((key) => a.values[key] === b.values[key]) && sameData(a.tone, b.tone);
}

/** Whether a layer draws in colours of its own: not the picture's, and at least one swatch or palette colour. */
function hasOwnColours(layer: Layer): boolean {
  const effect = effectById(layer.effect);
  return Boolean(effect && !takesPictureColours(effect, layer.values) && layerColours(effect, layer.values).length);
}

/** Whether two layers on one effect draw in the same colours: the same source and fixed palette, the colours in any order. */
function sameColours(a: Layer, b: Layer): boolean {
  const effect = effectById(a.effect);
  if (!effect || a.effect !== b.effect) return false;
  const fixed = effect.colours.fixed?.key;
  if (usesPictureColours(effect, a.values) !== usesPictureColours(effect, b.values) || (fixed && a.values[fixed] !== b.values[fixed])) return false;
  return sameColourSet(layerColours(effect, a.values), layerColours(effect, b.values));
}

/** The look the preset after a work left on a layer of its effect; null when the layer can't be one of its. */
function presetLook(layer: Layer): Layer | null {
  const preset = presetById(layer.preset);
  return preset?.kind === "work" && preset.effect === layer.effect ? presetLayer(preset, layer.id) : null;
}

/**
 * The layer with the palette it still credits: kept while every colour it shows is the palette's (and not the
 * picture's). The same object when it stays.
 */
export function settleLayer(layer: Layer, palettes: (post: string) => ArchivePalette | undefined = poolPalette): Layer {
  if (layer.palette === null) return layer;
  const effect = effectById(layer.effect);
  const taken = palettes(layer.palette);
  const kept = Boolean(taken && effect && !takesPictureColours(effect, layer.values) && coloursAllFrom(layerColours(effect, layer.values), taken.colours));
  return kept ? layer : { ...layer, palette: null };
}

/** What a preset's layer credits its work as it is now: After, Started from, or nothing once nothing of the work is left. */
function presetCredit(layer: Layer): CreditKind | null {
  const left = presetLook(layer);
  if (!left) return null;
  // its blend, opacity and mask aren't its look: a preset's layer laid over others at half strength is still After
  if (sameData(layer.values, left.values) && sameData(layer.tone, left.tone)) return "After";
  // colours count only when the preset has its own: no colours, or the picture's, can't be the work's
  return sameLook(layer, left) || (hasOwnColours(left) && sameColours(layer, left)) ? "Started from" : null;
}

/** The design with every layer's credits settled; the same object when none changed. */
export function settleCredits<D extends Pick<Design, "layers">>(design: D, palettes?: (post: string) => ArchivePalette | undefined): D {
  const layers = design.layers.map((layer) => settleLayer(layer, palettes));
  return layers.every((layer, i) => layer === design.layers[i]) ? design : { ...design, layers };
}

/**
 * The design's credits, its layers as the editor settled them: each preset's work, top layer first, then each
 * palette's; each work once, public works only. A hidden layer isn't in the picture, so it credits nothing until it
 * shows again.
 */
export function designCredits(design: Pick<Design, "layers">, works: Works): Credit[] {
  const credits: Credit[] = [];
  const credit = (kind: CreditKind, post: string) => {
    const work = works[post];
    if (work && !credits.some((c) => c.post === post)) credits.push(creditTo(kind, work));
  };
  const shown = [...design.layers].reverse().filter((layer) => !layer.hidden);
  for (const layer of shown) {
    const kind = layer.preset !== null ? presetCredit(layer) : null;
    if (kind) credit(kind, layer.preset!); // a preset after a work is named by its post
  }
  for (const layer of shown) if (layer.palette !== null) credit("Colours from", layer.palette);
  return credits;
}
