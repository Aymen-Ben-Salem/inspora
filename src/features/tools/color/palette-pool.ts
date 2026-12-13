import { ARCHIVE_PALETTES, type ArchivePalette, isRichPalette } from "./archive-palettes";
import { MORE_PALETTES } from "./more-palettes";

// The palette pool: palettes taken from works on Inspora, shared by the tools. Moving Backgrounds' 23 come first and
// never change, because its links name a palette by its place in that list; the rest were added after them, from the
// posters of the works behind Image Effects' presets and of the other works Marko took palettes from. Moving
// Backgrounds' panel lists its 23; its Remix and its links take any of them. A palette shows only while its work is
// public (the catalog says, on the server), and picking one credits the work ("Colours from").

export type { ArchivePalette } from "./archive-palettes";

/** Every palette, Backgrounds' 23 first, in a fixed order: new ones only ever go at the end. */
export const PALETTE_POOL: readonly ArchivePalette[] = [...ARCHIVE_PALETTES, ...MORE_PALETTES];

/** Every work the pool takes colours from, for the page to load from the catalog. */
export const POOL_POSTS: readonly string[] = PALETTE_POOL.map((palette) => palette.post);

/** A pool palette by its work's slug. */
export function poolPalette(post: string | null | undefined): ArchivePalette | undefined {
  return post ? PALETTE_POOL.find((palette) => palette.post === post) : undefined;
}

/** The pool's palettes whose work is public now, in the pool's order. */
export const publicPalettes = (works: Readonly<Record<string, unknown>>) => PALETTE_POOL.filter((palette) => Boolean(works[palette.post]));

/** The public palettes Remix draws from: those with real colour in them, as Backgrounds' Remix asks. */
export const remixPalettes = (works: Readonly<Record<string, unknown>>) => publicPalettes(works).filter((palette) => isRichPalette(palette.colours));
