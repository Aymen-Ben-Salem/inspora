import { archivePalette } from "../backgrounds/color/archive-palettes";
import { type Credit, type Origin, creditLine } from "../backgrounds/credits";
import { lookById } from "../backgrounds/looks";
import type { LookId } from "../backgrounds/looks/types";
import { presetById, workPreset } from "../backgrounds/presets";
import { MAX_SHARE_TITLE } from "./ids";

// A short link's title is written by the tool, never by a person: what the design is and whose work is in it, with
// the credits code and prompts carry ("Satin · After Shader Dial by @raul_dronca"). It is what X, WhatsApp and
// Slack show under the preview, so nobody can put words of their own on an Inspora link.


/** What a design is called: its Inspora preset's name, else its shape's ("Silk"). */
export function designName(design: { look: LookId; origin: Origin }): string {
  const preset = presetById(design.origin.preset);
  return preset?.kind === "house" ? preset.name : lookById(design.look).name;
}

/** The title for a short link to this design. */
export function shareTitle(design: { look: LookId; origin: Origin }, credits: readonly Credit[]): string {
  const title = [designName(design), creditLine(credits)].filter(Boolean).join(" · ");
  const characters = [...title];
  return characters.length <= MAX_SHARE_TITLE ? title : `${characters.slice(0, MAX_SHARE_TITLE - 1).join("").trimEnd()}…`;
}

/** The works a design can credit (its preset's, its shape's, its palette's), so only those are read from the catalog. */
export function creditablePosts(design: { look: LookId; origin: Origin }): string[] {
  const posts = [workPreset(design.origin.preset)?.post, lookById(design.look).shapeAfter?.post, archivePalette(design.origin.palette)?.post];
  return [...new Set(posts.filter((post): post is string => Boolean(post)))];
}
