import { POOL_POSTS } from "../../color/palette-pool";
import { LOOKS } from "../looks";
import { WORK_PRESETS } from "./works";

/** Every post Moving Backgrounds credits: its work presets, the palettes from works (Remix draws on them all) and the works two looks are shaped after. */
export const CREDITED_POSTS: readonly string[] = [
  ...new Set([
    ...WORK_PRESETS.map((preset) => preset.post),
    ...POOL_POSTS,
    ...LOOKS.flatMap((look) => (look.shapeAfter ? [look.shapeAfter.post] : [])),
  ]),
];
