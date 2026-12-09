import { ARCHIVE_PALETTES } from "../../color/archive-palettes";
import { LOOKS } from "../looks";
import { WORK_PRESETS } from "./works";

/** Every post Moving Backgrounds credits: its work presets, its archive palettes and the works two looks are shaped after. */
export const CREDITED_POSTS: readonly string[] = [
  ...new Set([
    ...WORK_PRESETS.map((preset) => preset.post),
    ...ARCHIVE_PALETTES.map((palette) => palette.post),
    ...LOOKS.flatMap((look) => (look.shapeAfter ? [look.shapeAfter.post] : [])),
  ]),
];
