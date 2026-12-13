import { hexToOklab, chromaOf, oklabToHex } from "../color/oklab";
import { nextColour, toHex } from "../color/palette";
import { shuffleColours } from "../color/shuffle";
import { isShown, usesPictureColours } from "./design";
import type { LayerValues } from "./presets";
import { PALETTE_MAX, paletteValue } from "./engine/colour";
import type { ColourRole, EffectEntry } from "./table";

// A layer's colours, as the Colours panel, Shuffle, Remix and Variations change them. Pure functions of an effect and a
// layer's values: each returns only the colour values it sets (its roles, Custom or Original, the fixed palette, the
// palette an effect draws along), for a "colours" change. General colour technique; the way a palette is given to the
// roles follows Marko's recolour (dd71277): the paper takes the end of the palette the layer's paper sits at, so a dark
// look stays dark, and the ink takes the most colourful colour that reads on it.

export type ColourValues = Record<string, string>;
export type ColourSource = "custom" | "image";

/** The contrast the ink keeps from the paper after Shuffle (WCAG's for graphics). */
export const READABLE = 3;

const linear = (v: number) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
/** A colour's relative luminance (WCAG). */
export function luminance(hex: string): number {
  const [r, g, b] = [1, 3, 5].map((i) => linear(parseInt(hex.slice(i, i + 2), 16) / 255));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
/** The contrast ratio between two colours, 1 to 21. */
export const contrast = (a: string, b: string) => (Math.max(luminance(a), luminance(b)) + 0.05) / (Math.min(luminance(a), luminance(b)) + 0.05);

/** The roles that show for these values (a role can depend on a setting). */
export const shownRoles = (effect: EffectEntry, values: LayerValues): ColourRole[] => effect.colours.roles.filter((r) => isShown(r.when, values));

/** The colours an effect's palette holds now ("#rrggbb,…"); none when it takes them from the picture. */
export function palColours(values: LayerValues): string[] {
  const pal = paletteValue(values.pal);
  return pal ? pal.split(",") : [];
}

/**
 * Whether an effect's palette is a gradient map between its ink and its paper (Duotone): with no palette it maps
 * between those two. Every other effect that draws along a palette takes the picture's colours when it has none.
 */
export const paletteIsMap = (effect: EffectEntry) => Boolean(effect.colours.palette) && effect.colours.roles.some((r) => r.key === "ink");

/** Whether the picture gives the layer its colours: its Original, or no palette on an effect that would take the picture's. */
export const takesPictureColours = (effect: EffectEntry, values: LayerValues) =>
  usesPictureColours(effect, values) || Boolean(effect.colours.palette && !paletteIsMap(effect) && !palColours(values).length);

/** Every key the Colours panel sets: the roles, Custom or Original, the palette and the fixed palettes. */
export function colourKeys(effect: EffectEntry): Set<string> {
  const keys = new Set<string>(effect.colours.roles.map((r) => r.key));
  if (effect.colours.original) keys.add("colour");
  if (effect.colours.palette) keys.add("pal");
  if (effect.colours.fixed) keys.add(effect.colours.fixed.key);
  return keys;
}

/** The roles the panel shows a swatch for: on Original, only the paper. */
export const swatchRoles = (effect: EffectEntry, values: LayerValues) => shownRoles(effect, values).filter((r) => !usesPictureColours(effect, values) || r.key === "paper");

/** The colours the layer draws with now: its swatches' (an optional one turned off aside), then its palette's. */
export function layerColours(effect: EffectEntry, values: LayerValues): string[] {
  const roles = swatchRoles(effect, values).map((r) => String(values[r.key] ?? "")).filter(Boolean);
  return [...roles, ...(effect.colours.palette && !usesPictureColours(effect, values) ? palColours(values) : [])];
}

/** Whether the layer's ink reads on its paper: 3:1 or more where both show. */
export function readable(effect: EffectEntry, values: LayerValues): boolean {
  if (usesPictureColours(effect, values)) return true;
  const shown = new Set(shownRoles(effect, values).map((r) => r.key));
  const ink = String(values.ink ?? ""), paper = String(values.paper ?? "");
  return !shown.has("ink") || !shown.has("paper") || !ink || !paper || contrast(ink, paper) >= READABLE;
}

/** Custom's value for an effect that can draw in the picture's colours. */
const custom = (effect: EffectEntry) => effect.colours.original?.custom.value;

/**
 * The switches a palette needs to show: Custom instead of the picture's colours, and the fixed palette's choice that
 * shows the roles (Dither's Your inks, Thermal's Inks) instead of a fixed one.
 */
function ownColours(effect: EffectEntry, values: LayerValues): ColourValues {
  const out: ColourValues = {};
  const value = custom(effect);
  if (value && values.colour !== value) out.colour = value;
  const fixed = effect.colours.fixed;
  if (fixed) {
    const shows = effect.colours.roles.flatMap((r) => r.when ?? []).find((rule) => rule.key === fixed.key && "is" in rule);
    if (shows && "is" in shows && !shows.is.includes(String(values[fixed.key]))) out[fixed.key] = shows.is[0];
  }
  return out;
}

const lightness = (hex: string) => hexToOklab(hex)[0];
const distinct = (colours: readonly string[]) => [...new Set(colours.map((c) => toHex(c)).filter((c): c is string => c !== null))];

/**
 * A palette given to the layer, in its own colours only: the paper takes the palette's darkest colour on a dark look
 * and its lightest on a light one; the inks the most colourful colours that read on it (3:1), then the rest by
 * contrast; an effect that draws along a palette takes the others. An optional colour that is off stays off. Nothing
 * for an effect that keeps the picture's colours, or for fewer than two colours.
 */
export function withPalette(effect: EffectEntry, values: LayerValues, colours: readonly string[]): ColourValues {
  const pal = distinct(colours);
  if (effect.ownColours || pal.length < 2) return {};
  const out = ownColours(effect, values);
  const next = { ...values, ...out };
  const roles = shownRoles(effect, next);
  const byLight = [...pal].sort((a, b) => lightness(a) - lightness(b));
  const paperRole = roles.find((r) => r.key === "paper");
  const paper = paperRole ? (lightness(String(values.paper || paperRole.value)) < 0.5 ? byLight[0] : byLight.at(-1)!) : null;
  const others = paper ? pal.filter((c) => c !== paper) : pal;
  const away = (c: string) => (paper ? Math.abs(lightness(c) - lightness(paper)) : 0);
  const score = (c: string) => chromaOf(hexToOklab(c)) + 0.5 * away(c);
  const reads = others.filter((c) => !paper || contrast(c, paper) >= READABLE).sort((a, b) => score(b) - score(a));
  const order = [...reads, ...others.filter((c) => !reads.includes(c)).sort((a, b) => away(b) - away(a))];
  if (paper) out.paper = paper;
  roles.filter((r) => r.key !== "paper" && !(r.optional && !values[r.key])).forEach((role, i) => {
    out[role.key] = order[i % order.length];
  });
  if (effect.colours.palette) {
    // from the paper outward: the order a gradient map runs (Duotone's), and the inks' order on the others
    const along = [...(others.length >= 2 || paletteIsMap(effect) ? others : pal)].sort((a, b) => away(a) - away(b));
    if (paletteIsMap(effect)) out.ink = along.pop()!; // the map's far end
    out.pal = along.slice(0, paletteMax(effect)).join(",");
  }
  return out;
}

/** An ink moved toward black on a light paper (white on a dark one) until it reads. */
function apart(ink: string, paper: string): string {
  if (contrast(ink, paper) >= READABLE) return ink;
  const to = luminance(paper) > 0.18 ? 0 : 255;
  const rgb = [1, 3, 5].map((i) => parseInt(ink.slice(i, i + 2), 16));
  for (let t = 0.05; t < 1; t += 0.05) {
    const mixed = "#" + rgb.map((v) => Math.round(v + (to - v) * t).toString(16).padStart(2, "0")).join("");
    if (contrast(mixed, paper) >= READABLE) return mixed;
  }
  return to ? "#ffffff" : "#000000";
}

/**
 * Shuffle: new colours that hold together (shared Shuffle's schemes, in OKLCH), given to the layer as a palette is,
 * and always readable: the ink keeps 3:1 from the paper, moved toward black or white when no try gives that.
 */
export function shuffled(effect: EffectEntry, values: LayerValues, random: () => number = Math.random): ColourValues {
  if (effect.ownColours) return {};
  const now = layerColours(effect, { ...values, ...ownColours(effect, values) });
  const from = now.length >= 2 ? now : ["#1e1e1d", "#f4f1ea"];
  let next: ColourValues = {};
  for (let tries = 0; tries < 8; tries++) {
    next = withPalette(effect, values, shuffleColours({ colours: from, locks: from.map(() => false) }, random).colours);
    if (readable(effect, { ...values, ...next })) return next;
  }
  const merged = { ...values, ...next };
  return { ...next, ink: apart(String(merged.ink), String(merged.paper)) };
}

/**
 * Colours typed or pasted as hex codes, in the list's order: the swatches first, then the palette's (the most it
 * holds). Null when there are fewer codes than swatches.
 */
export function fromHexList(effect: EffectEntry, values: LayerValues, colours: readonly string[]): ColourValues | null {
  const roles = swatchRoles(effect, values).filter((r) => values[r.key]);
  if (colours.length < roles.length) return null;
  const out: ColourValues = Object.fromEntries(roles.map((r, i) => [r.key, colours[i]]));
  const rest = colours.slice(roles.length);
  if (effect.colours.palette && palColours(values).length && rest.length >= 2) out.pal = rest.slice(0, paletteMax(effect)).join(",");
  return out;
}

/** The most colours an effect's palette holds. */
export const paletteMax = (effect: EffectEntry) => effect.colours.paletteMax ?? PALETTE_MAX;

/** The colour halfway between two, in OKLab. */
const halfway = (a: string, b: string) => {
  const [x, y] = [hexToOklab(a), hexToOklab(b)];
  return oklabToHex([(x[0] + y[0]) / 2, (x[1] + y[1]) / 2, (x[2] + y[2]) / 2]);
};

/** An optional colour that shows but is off (Stipple's Highlights): + turns it on. */
const offRole = (effect: EffectEntry, values: LayerValues) => shownRoles(effect, values).find((r) => r.optional && !values[r.key]);

/** Whether + after the swatches has a colour to add: an optional one that is off, or one more in the palette. */
export function canAddColour(effect: EffectEntry, values: LayerValues): boolean {
  if (effect.ownColours || usesPictureColours(effect, values)) return false;
  return Boolean(offRole(effect, values)) || Boolean(effect.colours.palette && palColours(values).length < paletteMax(effect));
}

/**
 * The colour + adds, and the swatch to open on it ("pal:<n>" for the palette's): the optional colour that is off, or
 * one more after the palette's last. A palette taken from the picture becomes a fixed one first, `picture` (its
 * colours) and then the new one; null until they are known, and when there is nothing to add.
 */
export function addColour(effect: EffectEntry, values: LayerValues, picture: readonly string[] = []): { values: ColourValues; open: string } | null {
  if (!canAddColour(effect, values)) return null;
  const role = offRole(effect, values);
  if (role) return { values: { [role.key]: nextColour(layerColours(effect, values).at(-1) ?? "#808080") }, open: role.key };
  let pal = palColours(values);
  if (!pal.length && !paletteIsMap(effect)) pal = distinct(picture).slice(0, paletteMax(effect) - 1);
  if (!pal.length && !paletteIsMap(effect)) return null;
  const added = pal.length ? nextColour(pal.at(-1)!) : halfway(String(values.paper), String(values.ink)); // Duotone's first: mid-map
  return { values: { pal: [...pal, added].join(",") }, open: `pal:${pal.length}` };
}

/** The colours the other way round: the swatches among themselves (ink to paper), and the palette on its own. */
export function reversed(effect: EffectEntry, values: LayerValues): ColourValues {
  const roles = swatchRoles(effect, values).filter((r) => values[r.key]);
  const out: ColourValues = Object.fromEntries(roles.map((r, i) => [r.key, String(values[roles[roles.length - 1 - i].key])]));
  const pal = effect.colours.palette && !usesPictureColours(effect, values) ? palColours(values) : [];
  if (pal.length) out.pal = [...pal].reverse().join(",");
  return out;
}

/**
 * Custom or Original, each with its own paper: the paper the layer leaves is kept (`kept`, in the editor), and the one
 * it goes to comes back; Original's first paper is the effect's own.
 */
export function switchSource(effect: EffectEntry, values: LayerValues, to: ColourSource, kept: Partial<Record<ColourSource, string>>): { values: ColourValues; kept: Partial<Record<ColourSource, string>> } {
  const value = custom(effect);
  const from: ColourSource = usesPictureColours(effect, values) ? "image" : "custom";
  if (!value || from === to) return { values: {}, kept };
  const hasPaper = effect.colours.roles.some((r) => r.key === "paper");
  const paper = hasPaper ? (kept[to] ?? (to === "image" ? effect.colours.roles.find((r) => r.key === "paper")!.value : undefined)) : undefined;
  return {
    values: { colour: to === "image" ? "image" : value, ...(paper ? { paper } : {}) },
    kept: hasPaper ? { ...kept, [from]: String(values.paper ?? "") } : kept,
  };
}
