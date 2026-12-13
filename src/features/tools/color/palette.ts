import { hexToOklab, hexToSrgb, oklabToHex } from "./oklab";

// A design's colours: 2 to 6 of them, as in Marko's tool (dd71277). Each can be locked, so Shuffle keeps it in its
// place. Locks belong to the editor, not to the design or its link; they follow their colours when one is
// removed or the order is reversed, and a preset or a palette clears them.

export const MIN_COLOURS = 2;
export const MAX_COLOURS = 6;

/** The colours and, for each, whether it is locked. `locks` is as long as `colours`. */
export type Swatches = { colours: readonly string[]; locks: readonly boolean[] };

/** No colour locked. */
export const unlocked = (count: number): boolean[] => Array.from({ length: count }, () => false);

/** Colours with no locks. */
export const swatches = (colours: readonly string[]): Swatches => ({ colours: [...colours], locks: unlocked(colours.length) });

/** "#abc", "abc", "#AABBCC" or "aabbcc" as "#aabbcc"; null for anything else. */
export function toHex(value: string): string | null {
  const rgb = hexToSrgb(value);
  return rgb ? "#" + rgb.map((v) => Math.round(v * 255).toString(16).padStart(2, "0")).join("") : null;
}

/**
 * A list of hex codes as typed or pasted (from a palette site, a design file): codes split by spaces, commas,
 * semicolons or new lines, each with or without # and in 3 or 6 digits. Words around them are skipped, but a word
 * with a digit or # in it must be a code. Null unless it comes to 2 to 6 codes.
 */
export function hexList(text: string): string[] | null {
  const colours: string[] = [];
  for (const word of text.split(/[\s,;]+/).filter(Boolean)) {
    const hex = toHex(word);
    if (hex && /^#?[0-9a-f]{3}([0-9a-f]{3})?$/i.test(word)) colours.push(hex);
    else if (/[\d#]/.test(word)) return null;
  }
  return colours.length >= MIN_COLOURS && colours.length <= MAX_COLOURS ? colours : null;
}

/** Locks kept for the colours still in their place; a new colour comes unlocked. */
export const locksFor = (next: readonly string[], { colours, locks }: Swatches): boolean[] => next.map((c, i) => colours[i] === c && locks[i]);

/**
 * One more colour after the last: a step lighter (darker after a light one) and a little less colourful, so it
 * belongs to the palette and stays inside sRGB. Nothing changes at six.
 */
export function addColour({ colours, locks }: Swatches): Swatches {
  if (colours.length >= MAX_COLOURS) return { colours, locks };
  return { colours: [...colours, nextColour(colours.at(-1) ?? "#808080")], locks: [...locks, false] };
}

/** The colour + adds after `last`: a step lighter (darker after a light one) and a little less colourful. */
export function nextColour(last: string): string {
  const [L, a, b] = hexToOklab(last);
  return oklabToHex([Math.max(0.12, Math.min(0.97, L + (L > 0.7 ? -0.2 : 0.14))), a * 0.8, b * 0.8]);
}

/** Without the colour at `index` (and its lock). Nothing changes at two. */
export function removeColour({ colours, locks }: Swatches, index: number): Swatches {
  if (colours.length <= MIN_COLOURS || index < 0 || index >= colours.length) return { colours, locks };
  return { colours: colours.filter((_, i) => i !== index), locks: locks.filter((_, i) => i !== index) };
}

/** The colours the other way round; each lock stays with its colour. */
export const reverseColours = ({ colours, locks }: Swatches): Swatches => ({ colours: [...colours].reverse(), locks: [...locks].reverse() });

/** The colour at `index` changed; its lock stays. */
export function setColour({ colours, locks }: Swatches, index: number, hex: string): Swatches {
  const value = toHex(hex);
  if (!value || index < 0 || index >= colours.length) return { colours, locks };
  return { colours: colours.map((c, i) => (i === index ? value : c)), locks };
}

/** The colour at `index` locked, or unlocked. */
export const toggleLock = ({ colours, locks }: Swatches, index: number): Swatches => ({ colours, locks: locks.map((on, i) => (i === index ? !on : on)) });

/** Locks lined up with the colours: missing ones are off, extra ones go. */
export const alignLocks = (locks: readonly boolean[], count: number): boolean[] => Array.from({ length: count }, (_, i) => locks[i] ?? false);

/** The mean OKLab lightness of the colours, 0..1. */
export function meanLightness(colours: readonly string[]): number {
  return colours.length ? colours.reduce((sum, colour) => sum + hexToOklab(colour)[0], 0) / colours.length : 0;
}

/** Above this mean lightness a palette is light, and Shuffle keeps it light: every new colour is at least 0.8. */
export const LIGHT_PALETTE = 0.78;

/** Whether Shuffle keeps these colours light (paper, daylight and pastel palettes). */
export const shufflesLight = (colours: readonly string[]) => meanLightness(colours) > LIGHT_PALETTE;

/** The same colours, in any order (a reversed palette is still that palette). */
export function sameColourSet(a: readonly string[], b: readonly string[]): boolean {
  if (a.length !== b.length) return false;
  const key = (colours: readonly string[]) => colours.map((c) => toHex(c) ?? c).sort().join();
  return key(a) === key(b);
}

/** Every colour of `colours` is one of `palette`'s (some may be gone, reordered or repeated). */
export function coloursAllFrom(colours: readonly string[], palette: readonly string[]): boolean {
  const from = new Set(palette.map((c) => toHex(c) ?? c));
  return colours.length > 0 && colours.every((c) => from.has(toHex(c) ?? c));
}
