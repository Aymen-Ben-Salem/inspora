import { archivePalette } from "./color/archive-palettes";
import { coloursAllFrom, sameColourSet } from "./color/palette";
import { lookById } from "./looks";
import { presetById, sameAsPreset, workPreset } from "./presets";
import { type Works, workHref } from "./presets/catalog-work";
import type { BackgroundDesign } from "./renderer/design";

// Who a design credits. A design names every creator whose work is in it:
//   After         the preset made after their work, exactly as it comes;
//   Started from  that preset, changed, while its shape or its colours are still the work's;
//   Shape after   a look built after their work (Contours, Ribbons), whenever the look is used;
//   Colours from  a palette from their work, all of it (in any order);
//   Colours started from  part of that palette, while every colour is still one of its own.
// A credit survives only while the look or colours are still theirs, and once nothing of the work is left it is
// gone for good: going back to the preset's shape later doesn't bring it back (undo does). Marko's rules (dd71277),
// with palettes picked by hand as well as by Remix.

export type CreditKind = "After" | "Started from" | "Shape after" | "Colours from" | "Colours started from";

/**
 * Where a design came from: the preset it started from and the archive palette its colours came from (by post
 * slug). The editor keeps it beside the design and settles it after every change.
 */
export type Origin = { preset: string | null; palette: string | null };

export const NO_ORIGIN: Origin = { preset: null, palette: null };

export type Credit = {
  kind: CreditKind;
  post: string;
  title: string;
  /** `username` without the @. */
  creator: { name: string; username: string };
  /** The work's page; null for a look's work that isn't public any more (credited by name only). */
  href: string | null;
};

/**
 * The origin once a change has settled: a preset stays while the design keeps its shape (look) or its colours (in
 * any order); a palette stays while every colour is one of its own (some removed or reordered is fine). Returns
 * the same object when nothing changed.
 */
export function settleOrigin(design: Pick<BackgroundDesign, "look" | "colours">, origin: Origin): Origin {
  const preset = presetById(origin.preset);
  const keepPreset = Boolean(preset && (design.look === preset.design.look || sameColourSet(design.colours, preset.design.colours)));
  const palette = archivePalette(origin.palette);
  const keepPalette = Boolean(palette && coloursAllFrom(design.colours, palette.colours));
  const presetKept = keepPreset ? origin.preset : null;
  const paletteKept = keepPalette ? origin.palette : null;
  return presetKept === origin.preset && paletteKept === origin.palette ? origin : { preset: presetKept, palette: paletteKept };
}

/**
 * The design's credits, in order: the preset's work, the look's, the palette's (each work once). A work that
 * isn't public isn't credited, except a look's, which keeps its name without a link.
 */
export function designCredits(design: BackgroundDesign, origin: Origin, works: Works): Credit[] {
  const settled = settleOrigin(design, origin);
  const credits: Credit[] = [];
  const credit = (kind: CreditKind, post: string) => {
    const work = works[post];
    if (work && !credits.some((c) => c.post === post)) credits.push({ kind, post, title: work.title, creator: work.creator, href: workHref(post) });
  };

  const preset = workPreset(settled.preset);
  if (preset) credit(sameAsPreset(design, preset) ? "After" : "Started from", preset.post);

  const form = lookById(design.look).shapeAfter;
  if (form && !credits.some((c) => c.post === form.post)) {
    if (works[form.post]) credit("Shape after", form.post);
    else credits.push({ kind: "Shape after", post: form.post, title: form.title, creator: { name: form.creator.name, username: form.creator.handle }, href: null });
  }

  const palette = archivePalette(settled.palette);
  if (palette) credit(sameColourSet(design.colours, palette.colours) ? "Colours from" : "Colours started from", palette.post);
  return credits;
}

/**
 * The one credit a file name or a link's title carries (`-by-<username>`): the preset's work while it is there,
 * unless the look changed to one built after another work; then that work; else the palette's.
 */
export function leadCredit(credits: readonly Credit[], design: Pick<BackgroundDesign, "look">): Credit | null {
  const preset = credits.find((c) => c.kind === "After" || c.kind === "Started from");
  const shape = credits.find((c) => c.kind === "Shape after");
  if (preset && (!shape || preset.kind === "After" || workPreset(preset.post)?.design.look === design.look)) return preset;
  return shape ?? credits.find((c) => c.kind === "Colours from" || c.kind === "Colours started from") ?? null;
}

/** The credits as one line: "After Shader Dial by @raul_dronca · Shape after Moving mountains by @nicforey". */
export function creditLine(credits: readonly Credit[]): string {
  return credits.map((c) => `${c.kind} ${c.title} by @${c.creator.username}`).join(" · ");
}
