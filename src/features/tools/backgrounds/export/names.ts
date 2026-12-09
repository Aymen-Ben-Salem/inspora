import { type NamedAfter, mediaFileName, textFileName } from "../../export/names";
import { type Credit, type Origin, leadCredit } from "../credits";
import type { LookId } from "../looks/types";
import { presetById } from "../presets";

// Moving Backgrounds' file names (../../export/names): inspora-night-drive-1920x1080.png,
// inspora-silk-by-raul_dronca-3840x2160-30fps.mp4, inspora-folio-1050x1200-left.png.

export type NameParts = {
  design: { look: LookId; origin: Origin };
  credits: readonly Credit[];
  width: number;
  height: number;
  ext: string;
  /** Video only: frames a second. */
  fps?: number;
  /** A pair's image: "left" or "right". */
  side?: "left" | "right";
};

/** A design's files start with the Inspora preset it came from, else its shape, then the creator it is after. */
function namedAfter(design: NameParts["design"], credits: readonly Credit[]): NamedAfter {
  const preset = presetById(design.origin.preset);
  return { what: preset?.kind === "house" ? preset.id : design.look, by: leadCredit(credits, design)?.creator.username ?? null };
}

/** The file's name: what the design is, `-by-<handle>` for the creator it is after, then the size. */
export function exportFileName({ design, credits, ...file }: NameParts): string {
  return mediaFileName({ ...namedAfter(design, credits), ...file });
}

/** A code or prompt file's name: like a picture's, without a size. */
export function codeFileName({ design, credits, ext, suffix }: Pick<NameParts, "design" | "credits" | "ext"> & { suffix?: string }): string {
  return textFileName({ ...namedAfter(design, credits), ext, suffix });
}
