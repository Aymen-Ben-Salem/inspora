import type { EffectEntry } from "../table";

// Colours as the engine draws them: each role of the layer's effect as RGB in 0..255, read from the layer's values.

export type Rgb = readonly [number, number, number];

/** A layer's colours: its effect's roles, and whether it draws in the picture's own colours (Original). */
export type Colours = {
  readonly ink: Rgb;
  readonly ink2: Rgb;
  readonly ink3: Rgb;
  /** The paper behind the marks. An effect that keeps the picture's colours has none of its own: the Vignette deepens toward OWN_PAPER. */
  readonly paper: Rgb;
  /** The effect's Original setting is on: its marks take the picture's colours. */
  readonly original: boolean;
  /**
   * The palette chosen for an effect that takes one (Duotone's gradient, Screen print's inks), light to dark as
   * given; empty for none. Read from the layer's `pal` when it is a list of colours: how a chosen palette reaches the
   * values is ticket 13's to settle.
   */
  readonly palette: readonly Rgb[];
};

/** The most colours a palette brings. */
export const PALETTE_MAX = 8;
const PALETTE = /^#[0-9a-f]{6}(,#[0-9a-f]{6})*$/i;

/**
 * A palette as a layer keeps it, when `pal` is a list of colours ("#rrggbb,#rrggbb,…"): its first PALETTE_MAX, in
 * lower case. Null for anything else. The design reader keeps `pal` by this, so what it keeps is what paletteOf reads.
 */
export function paletteValue(pal: unknown): string | null {
  if (typeof pal !== "string" || !PALETTE.test(pal)) return null;
  return pal.toLowerCase().split(",").slice(0, PALETTE_MAX).join(",");
}

/** A layer's `pal` as colours, when it is a list of them (paletteValue); anything else is no palette. */
export function paletteOf(pal: unknown): Rgb[] {
  const value = paletteValue(pal);
  return value ? value.split(",").map((hex) => rgbOf(hex)) : [];
}

/** The shade a Vignette deepens toward on an effect with no paper (Glass, Focus, Paint…): a near black, as in his build. */
export const OWN_PAPER = "#141210";
const BLACK: Rgb = [0, 0, 0];

const HEX = /^#[0-9a-f]{6}$/i;
/** A #rrggbb colour as RGB; anything else gives the fallback. */
export function rgbOf(hex: unknown, fallback: Rgb = BLACK): Rgb {
  if (typeof hex !== "string" || !HEX.test(hex)) return fallback;
  return [parseInt(hex.slice(1, 3), 16), parseInt(hex.slice(3, 5), 16), parseInt(hex.slice(5, 7), 16)];
}

/** Light, 0..1 (Rec. 709 weights on the stored values, as every effect reads it). */
export const lum = (c: Rgb) => (0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]) / 255;

/** The colours a layer draws with: its roles' values, each role's default where a value is missing or not a colour. */
export function layerColours(effect: EffectEntry, values: Readonly<Record<string, number | string>>): Colours {
  const role = (key: string, fallback: string) => {
    const def = effect.colours.roles.find((r) => r.key === key)?.value ?? fallback;
    return rgbOf(values[key], rgbOf(def));
  };
  return {
    ink: role("ink", "#000000"),
    ink2: role("ink2", "#000000"),
    ink3: role("ink3", "#000000"),
    paper: role("paper", effect.ownColours ? OWN_PAPER : "#ffffff"),
    original: Boolean(effect.colours.original) && values.colour === "image",
    palette: effect.colours.palette ? paletteOf(values.pal) : [],
  };
}

/**
 * Whether marks stand for light rather than shadow: the ink is lighter than the paper (cream lines on blue), or, for
 * marks in the picture's own colours, the paper is dark. Invert turns it round.
 */
export function lightMarks(colours: Colours, invert: boolean): boolean {
  const light = colours.original ? lum(colours.paper) < 0.4 : lum(colours.ink) > lum(colours.paper);
  return light !== invert;
}

/**
 * The picture's colour in a cell for a mark in Original colours (a dot, a character): a touch deeper on light paper
 * so pale colours still read, brighter and a little more saturated on dark paper, where they glow; then rounded to 32
 * steps a channel.
 */
export function markColour(r: number, g: number, b: number, darkPaper: boolean): [number, number, number] {
  let c = [r, g, b];
  if (!darkPaper) c = c.map((v) => v * 0.82);
  else {
    const m = (r + g + b) / 3;
    c = c.map((v) => Math.min(255, (m + (v - m) * 1.35) * 1.12 + 10));
  }
  return c.map((v) => Math.min(255, Math.round(v / 8) * 8)) as [number, number, number];
}
