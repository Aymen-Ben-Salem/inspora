import { type Credit as WorkCredit, creditTo } from "../credits/credit";
import type { Works } from "../credits/works";
import { type Design, type Layer, presetLayer, sameData } from "./design";
import { presetById } from "./presets";

// Who an Image Effects design credits, through the shared credit core. The design holds where its layers and colours
// came from: each layer names the preset it was made from, and the design names the palette its colours were taken
// from. Each layer is judged on its own, so a design with two presets credits both:
//   After         a preset after a work, its layer as the preset left it;
//   Started from  that preset, its layer's settings since changed;
//   Colours from  a palette taken from a work.
// How long a changed layer or a palette keeps its credit is ticket 13's (Backgrounds' rules).

export type CreditKind = "After" | "Started from" | "Colours from";

export type Credit = WorkCredit<CreditKind>;

/** Whether a layer still draws as its preset left it: the effect, its settings and its tone (not its place). */
const asPresetLeft = (layer: Layer, preset: Layer) => layer.effect === preset.effect && sameData(layer.values, preset.values) && sameData(layer.tone, preset.tone);

/** The design's credits: each preset's work, top layer first, then the palette's; each work once, public works only. */
export function designCredits(design: Pick<Design, "layers" | "origin">, works: Works): Credit[] {
  const credits: Credit[] = [];
  const credit = (kind: CreditKind, post: string) => {
    const work = works[post];
    if (work && !credits.some((c) => c.post === post)) credits.push(creditTo(kind, work));
  };
  for (const layer of [...design.layers].reverse()) {
    const preset = presetById(layer.preset);
    if (preset?.kind === "work") credit(asPresetLeft(layer, presetLayer(preset)) ? "After" : "Started from", preset.post);
  }
  if (design.origin.palette) credit("Colours from", design.origin.palette);
  return credits;
}
