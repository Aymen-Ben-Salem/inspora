import { fold } from "../search";

// File names for what a tool exports: what the design is, who it credits and its size, so two exports never land as
// "(1)" and a file shared on its own still names its creator: inspora-night-drive-1920x1080.png,
// inspora-silk-by-raul_dronca-3840x2160-30fps.mp4, inspora-folio-1050x1200-left.png.

const slug = (text: string) =>
  fold(text)
    .replace(/[^a-z0-9_]+/g, "-")
    .replace(/^-+|-+$/g, "");

/** What a file is named after: what the design is (a preset, a shape, an effect), and the creator it is after by username, or null. */
export type NamedAfter = { what: string; by: string | null };

/** `-by-<handle>` when the design is after someone's work. */
const byPart = (by: string | null) => {
  const handle = by ? slug(by) : "";
  return handle ? `by-${handle}` : "";
};

/**
 * A picture's or a clip's name: what it is, `-by-<handle>`, then its size, a clip's frame rate, a pair's side and a
 * tag of the tool's own (inspora-riso-1080x1350-before-after.png, inspora-riso-1200x2400-2-of-3.png).
 */
export function mediaFileName({ what, by, width, height, ext, fps, side, tag }: NamedAfter & { width: number; height: number; ext: string; fps?: number; side?: "left" | "right"; tag?: string }): string {
  return ["inspora", slug(what), byPart(by), `${width}x${height}`, fps ? `${fps}fps` : "", side ?? "", tag ? slug(tag) : ""]
    .filter(Boolean)
    .join("-")
    .concat(`.${ext}`);
}

/**
 * A code or prompt file's name: like a picture's, without a size: inspora-silk-by-raul_dronca.html,
 * inspora-folio.css, inspora-night-drive-prompt.md.
 */
export function textFileName({ what, by, ext, suffix }: NamedAfter & { ext: string; suffix?: string }): string {
  return ["inspora", slug(what), byPart(by), suffix ?? ""].filter(Boolean).join("-").concat(`.${ext}`);
}
