"use client";

import dynamic from "next/dynamic";
import { cssStill } from "@/features/tools/backgrounds/export/css-still";
import type { BackgroundDesign } from "@/features/tools/backgrounds/renderer";
import styles from "../tools.module.css";

// A live cover on a page that links to the tool (the tools list): the design's CSS still, with the renderer loaded
// once the cover is on screen. The navbar's Tools link prefetches the list from every page of the site, and a
// prefetch brings the list's own scripts along, so the renderer must not be one of them.
const LiveCanvas = dynamic(() => import("./live-canvas").then((module) => module.LiveCanvas), { ssr: false });

export function LiveCover({ design }: { design: BackgroundDesign }) {
  return (
    <div className={styles.liveCanvas} style={{ background: cssStill(design) }}>
      <LiveCanvas design={design} playing className={styles.liveCanvas} />
    </div>
  );
}
