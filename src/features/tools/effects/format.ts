import { creditLine } from "../credits/credit";
import type { DesignFormat } from "../designs/format";
import { MAX_CODE_LENGTH, decodeDesign, encodeDesign } from "./code/link";
import { designCredits } from "./credits";
import type { Design } from "./design";
import { layerName } from "./presets";

// Image Effects' designs as accounts and short links keep them: a design is its code, read with the same decoder as
// a link (a version it knows, every field in bounds, the exact length) and stored as the encoder writes it back, so
// a credit the design doesn't earn never reaches the database, and nothing about a picture of someone's own ever
// does. A short link's title says what the design is and whose work is in it ("Blueprint + Halftone · After Data
// cards by @studio"), in the tool's words only: never a text block's, which are the person's.

/** What a design is called in a short link's title: its layers that show, top first, by their names. */
export function designTitle(design: Pick<Design, "layers">): string {
  const names = [...design.layers].reverse().filter((layer) => !layer.hidden).map(layerName);
  return names.length ? names.join(" + ") : "Image Effects";
}

/** The works a design can credit (its layers' presets and palettes), so only those are read from the catalog. */
export function creditablePosts(design: Pick<Design, "layers">): string[] {
  return [...new Set(design.layers.flatMap((layer) => [layer.preset, layer.palette].filter((post): post is string => Boolean(post))))];
}

export const EFFECTS_FORMAT: DesignFormat = {
  maxCodeLength: MAX_CODE_LENGTH,
  read(code) {
    const design = decodeDesign(code);
    if (!design) return null;
    return {
      code: encodeDesign(design),
      // Image Effects keeps no colour locks
      colours: 0,
      credited: creditablePosts(design),
      title: (works) => [designTitle(design), creditLine(designCredits(design, works))].filter(Boolean).join(" · "),
    };
  },
};
