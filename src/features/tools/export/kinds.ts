/** Export's four tabs, the same in every tool: a picture, a clip, code for a site, and a prompt. */
export type ExportKind = "image" | "video" | "code" | "prompt";

/** The files an export makes. */
export type FileFormat = "png" | "jpg" | "webp" | "svg" | "txt" | "mp4" | "webm" | "gif";

/** A file format as every tool names it: PNG, WebP, MP4. */
export const FORMAT_NAME: Record<FileFormat, string> = { png: "PNG", jpg: "JPG", webp: "WebP", svg: "SVG", txt: "TXT", mp4: "MP4", webm: "WebM", gif: "GIF" };
