import { archivePalette } from "../color/archive-palettes";
import { creditLine } from "../credits/credit";
import type { DesignFormat } from "../designs/format";
import { MAX_CODE_LENGTH, decodeDesign, encodeDesign } from "./code/link";
import { type Origin, designCredits } from "./credits";
import { lookById } from "./looks";
import type { LookId } from "./looks/types";
import { presetById, workPreset } from "./presets";

// Moving Backgrounds' designs as accounts and short links keep them: a design is its long-link code, read with the
// same decoder as a link (a version it knows, every field in bounds, the exact length) and stored as the encoder
// writes it back, so a credit the design doesn't earn never reaches the database. A short link's title says what
// the design is and whose work is in it, with the credits code and prompts carry ("Satin · After Shader Dial by
// @raul_dronca"): it is what X, WhatsApp and Slack show under the preview.

/** What a design is called: its Inspora preset's name, else its shape's ("Silk"). */
export function designName(design: { look: LookId; origin: Origin }): string {
  const preset = presetById(design.origin.preset);
  return preset?.kind === "house" ? preset.name : lookById(design.look).name;
}

/** The works a design can credit (its preset's, its shape's, its palette's), so only those are read from the catalog. */
export function creditablePosts(design: { look: LookId; origin: Origin }): string[] {
  const posts = [workPreset(design.origin.preset)?.post, lookById(design.look).shapeAfter?.post, archivePalette(design.origin.palette)?.post];
  return [...new Set(posts.filter((post): post is string => Boolean(post)))];
}

export const BACKGROUNDS_FORMAT: DesignFormat = {
  maxCodeLength: MAX_CODE_LENGTH,
  read(code) {
    const design = decodeDesign(code);
    if (!design) return null;
    return {
      code: encodeDesign(design),
      colours: design.colours.length,
      credited: creditablePosts(design),
      title: (works) => [designName(design), creditLine(designCredits(design, design.origin, works))].filter(Boolean).join(" · "),
    };
  },
};
