import { SITE_URL } from "@/lib/seo";
import { type FileCredits, creditsForFile } from "../../export/metadata";
import { mediaFileName, textFileName } from "../../export/names";
import type { Credit } from "../credits";
import type { Design, Layer } from "../design";
import { presetName } from "../presets";
import { EFFECTS, effectById } from "../table";

// What an Image Effects file is named and says about itself, and whether a design can be a vector.
// Names: inspora-riso-by-raul_dronca-2048x2560.png, inspora-halftone-1080x1350-before-after.jpg,
// inspora-riso-1200x2400-2-of-3.png, inspora-ascii-1080x1350-zoom-in.mp4, inspora-ascii.txt.

/** The address files name as the tool they were made in. */
export const EFFECTS_URL = `${SITE_URL}/tools/effects`;

const visible = (design: Pick<Design, "layers">) => design.layers.filter((layer) => !layer.hidden);

/** What the design's files are named after: its top layer's preset, else its effect; the creator its lead credit names. */
export function namedAfter(design: Pick<Design, "layers">, credits: readonly Credit[]) {
  const top = visible(design).at(-1);
  const what = top ? (presetName(top.preset) ?? effectById(top.effect)?.name ?? top.effect) : "picture";
  return { what, by: credits[0]?.creator.username ?? null };
}

export type FileName = { design: Pick<Design, "layers">; credits: readonly Credit[]; ext: string; width: number; height: number; fps?: number; tag?: string };

/** A picture's or a clip's name. */
export function effectsFileName({ design, credits, ...file }: FileName): string {
  return mediaFileName({ ...namedAfter(design, credits), ...file });
}

/** A vector's or a text file's name: like a picture's, without a size (an SVG scales). */
export function effectsTextFileName(design: Pick<Design, "layers">, credits: readonly Credit[], ext: "svg" | "txt"): string {
  return textFileName({ ...namedAfter(design, credits), ext });
}

/** What the files say about themselves: the tool, the credits and the lead work's page. */
export function effectsFileCredits(credits: readonly Credit[]): FileCredits {
  return creditsForFile(`Inspora Image Effects, ${EFFECTS_URL}`, credits, credits[0] ?? null);
}

/** The effects that can be drawn as a vector, by name, for the line that says which can. */
const VECTOR_NAMES = EFFECTS.filter((effect) => effect.files.includes("svg")).map((effect) => effect.name);

const list = (names: readonly string[]) => (names.length < 2 ? names.join("") : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`);

/** The tone settings a vector can't draw, by their labels. */
const LEFT_OUT = [
  ["grain", "grain"],
  ["glow", "glow"],
  ["chroma", "chroma"],
  ["vignette", "vignette"],
] as const;

export type VectorCheck =
  | { ok: true; layer: Layer; formats: readonly ("svg" | "txt")[]; /** what the vector leaves out, in a line, or null */ note: string | null }
  | { ok: false; /** why there's no vector, in a line */ reason: string };

/**
 * Whether the design can be drawn as a vector: one visible layer, at Normal, full opacity and no mask, of an effect
 * that has one, and no text. A layer's grain, glow, chroma and vignette are left out, and the note says so.
 */
export function vectorCheck(design: Pick<Design, "layers" | "texts">): VectorCheck {
  const layers = visible(design);
  if (!layers.length) return { ok: false, reason: "Add an effect to export it as a vector." };
  if (layers.length > 1) return { ok: false, reason: "A vector is one effect alone: hide the other layers to export one." };
  const [layer] = layers, effect = effectById(layer.effect);
  if (!effect?.files.includes("svg")) return { ok: false, reason: `${effect?.name ?? "This effect"} is made of pixels, so it has no vector version. ${list(VECTOR_NAMES)} do.` };
  if (layer.blend !== "source-over" || layer.opacity < 1 || layer.mask.kind !== "none") return { ok: false, reason: "A vector is one effect with no blend, opacity or mask: set it back to export one." };
  if (design.texts.length) return { ok: false, reason: "Text can’t go in the vector: remove the text to export one." };
  const left = LEFT_OUT.filter(([key]) => layer.tone[key] > 0).map(([, label]) => label);
  return { ok: true, layer, formats: effect.files, note: left.length ? `The vector leaves out ${list(left)}.` : null };
}
