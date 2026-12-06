// A saved design's name: shown only to its owner. The tool names a design after its preset or shape ("Folio",
// "Folio 2"); a rename can say anything on one line.

/** The longest name, in characters. */
export const MAX_DESIGN_NAME = 60;

// Control characters, line and paragraph breaks, and the bidirectional overrides and isolates that can make a name
// read as something else. Joiners stay, so emoji sequences keep their shape.
const UNWANTED = /[\p{Cc}\u2028\u2029\u202A-\u202E\u2066-\u2069\uFEFF]+/gu;

/** The name as kept: one line, spaces collapsed, trimmed, 1–60 characters; null when empty or too long. */
export function cleanDesignName(value: unknown): string | null {
  if (typeof value !== "string" || value.length > MAX_DESIGN_NAME * 8) return null;
  const name = value.normalize("NFC").replace(UNWANTED, " ").replace(/\s+/g, " ").trim();
  const length = [...name].length;
  return length >= 1 && length <= MAX_DESIGN_NAME ? name : null;
}
