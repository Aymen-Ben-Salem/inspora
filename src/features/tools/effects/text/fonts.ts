// The text blocks' fonts: 82 open-licence families in 6 groups (spec, decision "Fonts"). Most are a Latin subset from
// Google Fonts; the 17 whose OFL reserves their name are stored whole (see `whole`). Each is stored on our R2 with its licence file beside it, and its licence confirmed against google/fonts:
// `npm run tools:effects-fonts` fetches, checks and uploads them, and checks storage against this table. A family
// loads only when a text block uses it (the engine's worker loads it: engine/text-fonts.ts); the font picker shows
// each name in a subset holding only that name's letters, a file of a few kilobytes (a whole family in its own file).
//
// A family is found by its id alone, and its files' addresses are made from the id: nothing read from a link or a
// saved design names a font any other way.

export const FONT_GROUPS = [
  { id: "display", label: "Display" },
  { id: "sans", label: "Sans" },
  { id: "serif", label: "Serif" },
  { id: "pixel", label: "Pixel" },
  { id: "mono", label: "Mono" },
  { id: "hand", label: "Hand" },
] as const;
export type FontGroup = (typeof FONT_GROUPS)[number]["id"];

/** SIL Open Font License 1.1, or Apache License 2.0. */
export type FontLicence = "ofl" | "apache";

/**
 * A family: its weights, lightest to boldest, and how it is cut: one variable file covering them all, or a file for
 * each weight it has.
 */
export type TextFont = {
  readonly id: string;
  readonly family: string;
  readonly group: FontGroup;
  readonly weights: readonly [number, number];
  readonly cut: "variable" | readonly number[];
  readonly licence: FontLicence;
  /**
   * Stored whole: the font's original files from google/fonts, unchanged but for WOFF 1.0's lossless compression. Its
   * OFL reserves its name, and a subset is a Modified Version, which may not carry that name (OFL FAQ 2.2.1, 2.6). So
   * the picker shows its name in its own regular file too. The user chose this over subsets or dropping the families,
   * 2026-12-13.
   */
  readonly whole?: true;
};

export const FONTS: readonly TextFont[] = [
  { id: "archivo", family: "Archivo Black", group: "display", weights: [400, 400], cut: [400], licence: "ofl" },
  { id: "syne", family: "Syne", group: "display", weights: [400, 800], cut: "variable", licence: "ofl" },
  { id: "unbounded", family: "Unbounded", group: "display", weights: [300, 900], cut: "variable", licence: "ofl" },
  { id: "anton", family: "Anton", group: "display", weights: [400, 400], cut: [400], licence: "ofl" },
  { id: "bebas", family: "Bebas Neue", group: "display", weights: [400, 400], cut: [400], licence: "ofl" },
  { id: "oswald", family: "Oswald", group: "display", weights: [200, 700], cut: "variable", licence: "ofl" },
  { id: "dela", family: "Dela Gothic One", group: "display", weights: [400, 400], cut: [400], licence: "ofl" },
  { id: "climate", family: "Climate Crisis", group: "display", weights: [400, 400], cut: [400], licence: "ofl" },
  { id: "bowlby", family: "Bowlby One", group: "display", weights: [400, 400], cut: [400], licence: "ofl", whole: true },
  { id: "rubikmono", family: "Rubik Mono One", group: "display", weights: [400, 400], cut: [400], licence: "ofl" },
  { id: "monoton", family: "Monoton", group: "display", weights: [400, 400], cut: [400], licence: "ofl", whole: true },
  { id: "bungee", family: "Bungee", group: "display", weights: [400, 400], cut: [400], licence: "ofl" },
  { id: "righteous", family: "Righteous", group: "display", weights: [400, 400], cut: [400], licence: "ofl", whole: true },
  { id: "krona", family: "Krona One", group: "display", weights: [400, 400], cut: [400], licence: "ofl", whole: true },
  { id: "michroma", family: "Michroma", group: "display", weights: [400, 400], cut: [400], licence: "ofl" },
  { id: "shrikhand", family: "Shrikhand", group: "display", weights: [400, 400], cut: [400], licence: "ofl" },
  { id: "abril", family: "Abril Fatface", group: "display", weights: [400, 400], cut: [400], licence: "ofl", whole: true },
  { id: "bagel", family: "Bagel Fat One", group: "display", weights: [400, 400], cut: [400], licence: "ofl" },
  { id: "orbitron", family: "Orbitron", group: "display", weights: [400, 900], cut: "variable", licence: "ofl", whole: true },
  { id: "audiowide", family: "Audiowide", group: "display", weights: [400, 400], cut: [400], licence: "ofl", whole: true },
  { id: "alfaslab", family: "Alfa Slab One", group: "display", weights: [400, 400], cut: [400], licence: "ofl", whole: true },
  { id: "chakra", family: "Chakra Petch", group: "display", weights: [500, 700], cut: [500, 700], licence: "ofl" },
  { id: "lobster", family: "Lobster", group: "display", weights: [400, 400], cut: [400], licence: "ofl", whole: true },
  { id: "grotesk", family: "Space Grotesk", group: "sans", weights: [300, 700], cut: "variable", licence: "ofl" },
  { id: "inter", family: "Inter", group: "sans", weights: [100, 900], cut: "variable", licence: "ofl" },
  { id: "manrope", family: "Manrope", group: "sans", weights: [200, 800], cut: "variable", licence: "ofl" },
  { id: "dmsans", family: "DM Sans", group: "sans", weights: [100, 1000], cut: "variable", licence: "ofl" },
  { id: "jakarta", family: "Plus Jakarta Sans", group: "sans", weights: [200, 800], cut: "variable", licence: "ofl" },
  { id: "outfit", family: "Outfit", group: "sans", weights: [100, 900], cut: "variable", licence: "ofl" },
  { id: "sora", family: "Sora", group: "sans", weights: [100, 800], cut: "variable", licence: "ofl" },
  { id: "geist", family: "Geist", group: "sans", weights: [100, 900], cut: "variable", licence: "ofl" },
  { id: "figtree", family: "Figtree", group: "sans", weights: [300, 900], cut: "variable", licence: "ofl" },
  { id: "onest", family: "Onest", group: "sans", weights: [100, 900], cut: "variable", licence: "ofl" },
  { id: "bricolage", family: "Bricolage Grotesque", group: "sans", weights: [200, 800], cut: "variable", licence: "ofl" },
  { id: "instrsans", family: "Instrument Sans", group: "sans", weights: [400, 700], cut: "variable", licence: "ofl" },
  { id: "hanken", family: "Hanken Grotesk", group: "sans", weights: [100, 900], cut: "variable", licence: "ofl" },
  { id: "schibsted", family: "Schibsted Grotesk", group: "sans", weights: [400, 900], cut: "variable", licence: "ofl" },
  { id: "montserrat", family: "Montserrat", group: "sans", weights: [100, 900], cut: "variable", licence: "ofl" },
  { id: "poppins", family: "Poppins", group: "sans", weights: [400, 700], cut: [400, 700], licence: "ofl" },
  { id: "archivov", family: "Archivo", group: "sans", weights: [100, 900], cut: "variable", licence: "ofl" },
  { id: "familjen", family: "Familjen Grotesk", group: "sans", weights: [400, 700], cut: "variable", licence: "ofl" },
  { id: "instrument", family: "Instrument Serif", group: "serif", weights: [400, 400], cut: [400], licence: "ofl" },
  { id: "playfair", family: "Playfair Display", group: "serif", weights: [400, 900], cut: "variable", licence: "ofl", whole: true },
  { id: "fraunces", family: "Fraunces", group: "serif", weights: [300, 900], cut: "variable", licence: "ofl" },
  { id: "dmserif", family: "DM Serif Display", group: "serif", weights: [400, 400], cut: [400], licence: "ofl", whole: true },
  { id: "garamond", family: "EB Garamond", group: "serif", weights: [400, 800], cut: "variable", licence: "ofl" },
  { id: "cormorant", family: "Cormorant Garamond", group: "serif", weights: [300, 700], cut: "variable", licence: "ofl" },
  { id: "caslon", family: "Libre Caslon Text", group: "serif", weights: [400, 700], cut: [400, 700], licence: "ofl" },
  { id: "youngserif", family: "Young Serif", group: "serif", weights: [400, 400], cut: [400], licence: "ofl" },
  { id: "bodoni", family: "Bodoni Moda", group: "serif", weights: [400, 900], cut: "variable", licence: "ofl" },
  { id: "gloock", family: "Gloock", group: "serif", weights: [400, 400], cut: [400], licence: "ofl" },
  { id: "italiana", family: "Italiana", group: "serif", weights: [400, 400], cut: [400], licence: "ofl", whole: true },
  { id: "newsreader", family: "Newsreader", group: "serif", weights: [200, 800], cut: "variable", licence: "ofl" },
  { id: "baskerville", family: "Libre Baskerville", group: "serif", weights: [400, 700], cut: "variable", licence: "ofl", whole: true },
  { id: "crimson", family: "Crimson Pro", group: "serif", weights: [200, 900], cut: "variable", licence: "ofl" },
  { id: "dmseriftext", family: "DM Serif Text", group: "serif", weights: [400, 400], cut: [400], licence: "ofl", whole: true },
  { id: "pixel", family: "Silkscreen", group: "pixel", weights: [400, 400], cut: [400], licence: "ofl" },
  { id: "press2p", family: "Press Start 2P", group: "pixel", weights: [400, 400], cut: [400], licence: "ofl", whole: true },
  { id: "vt323", family: "VT323", group: "pixel", weights: [400, 400], cut: [400], licence: "ofl" },
  { id: "pixelify", family: "Pixelify Sans", group: "pixel", weights: [400, 700], cut: "variable", licence: "ofl" },
  { id: "jersey", family: "Jersey 10", group: "pixel", weights: [400, 400], cut: [400], licence: "ofl" },
  { id: "tiny5", family: "Tiny5", group: "pixel", weights: [400, 400], cut: [400], licence: "ofl" },
  { id: "dotgothic", family: "DotGothic16", group: "pixel", weights: [400, 400], cut: [400], licence: "ofl" },
  { id: "workbench", family: "Workbench", group: "pixel", weights: [400, 400], cut: [400], licence: "ofl" },
  { id: "doto", family: "Doto", group: "pixel", weights: [100, 900], cut: "variable", licence: "ofl" },
  { id: "sixtyfour", family: "Sixtyfour", group: "pixel", weights: [400, 400], cut: [400], licence: "ofl" },
  { id: "micro5", family: "Micro 5", group: "pixel", weights: [400, 400], cut: [400], licence: "ofl" },
  { id: "mono", family: "Space Mono", group: "mono", weights: [400, 700], cut: [400, 700], licence: "ofl" },
  { id: "jetbrains", family: "JetBrains Mono", group: "mono", weights: [100, 800], cut: "variable", licence: "ofl" },
  { id: "plexmono", family: "IBM Plex Mono", group: "mono", weights: [400, 700], cut: [400, 700], licence: "ofl", whole: true },
  { id: "geistmono", family: "Geist Mono", group: "mono", weights: [100, 900], cut: "variable", licence: "ofl" },
  { id: "dmmono", family: "DM Mono", group: "mono", weights: [400, 500], cut: [400, 500], licence: "ofl" },
  { id: "majormono", family: "Major Mono Display", group: "mono", weights: [400, 400], cut: [400], licence: "ofl" },
  { id: "firacode", family: "Fira Code", group: "mono", weights: [300, 700], cut: "variable", licence: "ofl" },
  { id: "martian", family: "Martian Mono", group: "mono", weights: [100, 800], cut: "variable", licence: "ofl" },
  { id: "caveat", family: "Caveat", group: "hand", weights: [400, 700], cut: "variable", licence: "ofl" },
  { id: "marker", family: "Permanent Marker", group: "hand", weights: [400, 400], cut: [400], licence: "apache" },
  { id: "pacifico", family: "Pacifico", group: "hand", weights: [400, 400], cut: [400], licence: "ofl" },
  { id: "dancing", family: "Dancing Script", group: "hand", weights: [400, 700], cut: "variable", licence: "ofl", whole: true },
  { id: "homemade", family: "Homemade Apple", group: "hand", weights: [400, 400], cut: [400], licence: "apache" },
  { id: "rocksalt", family: "Rock Salt", group: "hand", weights: [400, 400], cut: [400], licence: "apache" },
  { id: "nothingyou", family: "Nothing You Could Do", group: "hand", weights: [400, 400], cut: [400], licence: "ofl" },
];

const BY_ID = new Map(FONTS.map((font) => [font.id, font]));
export const fontById = (id: string): TextFont | undefined => BY_ID.get(id);

/** The weights a family can be set in: every hundred across a variable cut, or the weights it has files for. */
export function weightsOf(font: TextFont): readonly number[] {
  if (font.cut !== "variable") return font.cut;
  const weights: number[] = [];
  for (let w = font.weights[0]; w <= font.weights[1]; w += 100) weights.push(w);
  return weights;
}

/** The weight the family has nearest to `weight` (the lighter one on a tie; 400's nearest when it isn't a number). */
export function snapWeight(font: TextFont, weight: number): number {
  const want = Number.isFinite(weight) ? weight : 400;
  return weightsOf(font).reduce((best, w) => (Math.abs(w - want) < Math.abs(best - want) ? w : best));
}

/** Where the text fonts are stored, under the media storage's address. A new version of a file gets a new folder. */
export const FONT_ROOT = "tools/effects/text-fonts/v1";

/** A font file: its key in storage and the weights it holds, as a FontFace's `weight` descriptor ("100 900" or "400"). */
export type FontFile = { readonly key: string; readonly weight: string };

/** Every file of a family. */
export function fontFiles(font: TextFont): readonly FontFile[] {
  const type = font.whole ? "woff" : "woff2";
  if (font.cut === "variable") return [{ key: `${FONT_ROOT}/${font.id}/${font.id}.${type}`, weight: `${font.weights[0]} ${font.weights[1]}` }];
  return font.cut.map((w) => ({ key: `${FONT_ROOT}/${font.id}/${font.id}-${w}.${type}`, weight: String(w) }));
}

/** The one file to load to set the family at a weight. */
export function fontFileFor(font: TextFont, weight: number): FontFile {
  const files = fontFiles(font);
  return font.cut === "variable" ? files[0] : files[font.cut.indexOf(snapWeight(font, weight))];
}

/** The file the font picker sets the family's name in: a subset of those letters alone, or a whole family's regular file. */
export const fontPreviewKey = (font: TextFont) => (font.whole ? fontFileFor(font, 400).key : `${FONT_ROOT}/${font.id}/name.woff2`);

/** The family's licence, stored beside its files: OFL.txt or LICENSE.txt, as google/fonts names them. */
export const fontLicenceKey = (font: TextFont) => `${FONT_ROOT}/${font.id}/${font.licence === "ofl" ? "OFL.txt" : "LICENSE.txt"}`;

/** A key in storage as an address, under the media storage's base address. */
export const fontUrl = (base: string, key: string) => `${base.replace(/\/+$/, "")}/${key}`;

/** The device's fonts nearest each group, after a family itself: where it isn't in yet, and for letters it lacks. */
export const FONT_FALLBACK: Readonly<Record<FontGroup, string>> = {
  display: '"Arial Black", Impact, sans-serif',
  sans: 'system-ui, -apple-system, "Segoe UI", Roboto, sans-serif',
  serif: 'Georgia, "Times New Roman", serif',
  pixel: '"Courier New", monospace',
  mono: "ui-monospace, Menlo, Consolas, monospace",
  hand: '"Segoe Print", "Bradley Hand", cursive',
};
