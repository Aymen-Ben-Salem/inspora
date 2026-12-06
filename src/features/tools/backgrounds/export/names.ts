import { type Credit, type Origin, leadCredit } from "../credits";
import type { LookId } from "../looks/types";
import { presetById } from "../presets";

// File names: what the design is, who it credits and its size, so two exports never land as "(1)" and a file
// shared on its own still names its creator: inspora-night-drive-1920x1080.png,
// inspora-silk-by-raul_dronca-3840x2160-30fps.mp4, inspora-folio-1050x1200-left.png.

const slug = (text: string) =>
  text
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/[^a-z0-9_]+/g, "-")
    .replace(/^-+|-+$/g, "");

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

/**
 * The file's name. It starts with the Inspora preset the design came from, else its shape, then `-by-<handle>`
 * for the creator the design is after, then the size.
 */
export function exportFileName({ design, credits, width, height, ext, fps, side }: NameParts): string {
  const preset = presetById(design.origin.preset);
  const what = preset?.kind === "house" ? preset.id : design.look;
  const lead = leadCredit(credits, design);
  const handle = lead ? slug(lead.creator.username) : "";
  return [
    "inspora",
    slug(what),
    handle ? `by-${handle}` : "",
    `${width}x${height}`,
    fps ? `${fps}fps` : "",
    side ?? "",
  ]
    .filter(Boolean)
    .join("-")
    .concat(`.${ext}`);
}

/**
 * A code or prompt file's name: like a picture's, without a size: inspora-silk-by-raul_dronca.html,
 * inspora-folio.css, inspora-night-drive-prompt.md.
 */
export function codeFileName({ design, credits, ext, suffix }: Pick<NameParts, "design" | "credits" | "ext"> & { suffix?: string }): string {
  const preset = presetById(design.origin.preset);
  const what = preset?.kind === "house" ? preset.id : design.look;
  const lead = leadCredit(credits, design);
  const handle = lead ? slug(lead.creator.username) : "";
  return ["inspora", slug(what), handle ? `by-${handle}` : "", suffix ?? ""].filter(Boolean).join("-").concat(`.${ext}`);
}
