"use client";

import type { CSSProperties, Ref } from "react";
import { useEffect, useImperativeHandle, useRef, useState, useSyncExternalStore } from "react";
import { cssStill as designStill } from "@/features/tools/backgrounds/export/css-still";
import { BackgroundPlayer, SITE_CATALOG, supportsWebGL2, type BackgroundDesign, type FollowSettings, type PlayerStats, type PlayerStatus } from "@/features/tools/backgrounds/renderer";

/** A still of the palette in plain CSS: shown behind the canvas while it links, and instead of it without WebGL2. */
export function cssStill(colours: readonly string[]): CSSProperties {
  const at = (i: number) => colours[Math.min(i, colours.length - 1)] ?? "#f2f2f2";
  return {
    background: [
      `radial-gradient(circle at 24% 30%, ${at(1)} 0, transparent 58%)`,
      `radial-gradient(circle at 76% 70%, ${at(2)} 0, transparent 62%)`,
      `radial-gradient(circle at 68% 20%, ${at(3)} 0, transparent 46%)`,
      `linear-gradient(160deg, ${at(0)}, ${at(colours.length - 1)})`,
    ].join(", "),
  };
}

const noop = () => () => {};
/** Whether this browser can draw the backgrounds; the server assumes it can. */
export const useWebGL2 = () => useSyncExternalStore(noop, supportsWebGL2, () => true);

const FALLBACK_NOTE: CSSProperties = {
  position: "absolute",
  left: 12,
  bottom: 12,
  margin: 0,
  maxWidth: "calc(100% - 24px)",
  padding: "6px 10px",
  borderRadius: 9,
  background: "rgb(255 255 255 / 0.86)",
  color: "#161616",
  fontSize: 13,
  lineHeight: 1.4,
};

const FILL: CSSProperties = { position: "absolute", inset: 0, width: "100%", height: "100%", display: "block" };
const COVER: CSSProperties = { ...FILL, opacity: 0, pointerEvents: "none" };

export type LiveCanvasHandle = {
  seek(phase: number): void;
  stats(): PlayerStats | null;
  /** Where in the loop the picture is now, 0..2π. */
  phase(): number;
};

/** How long a dropped context may stay away before the canvas is replaced (a browser may never give it back). */
const LOST_FOR_GOOD_MS = 3000;

/** What the picture shows; a change to anything else (the speed) never crossfades. */
const pictureKey = (d: BackgroundDesign) => JSON.stringify([d.look, d.colours, d.extra, d.size, d.warp, d.seed, d.mirror, d.centre, d.effects]);

const NO_FOLLOW: FollowSettings = { strength: 0 };

/**
 * A live background: the renderer's player on a canvas, with the palette in CSS behind it until the first frame
 * and instead of it where WebGL2 is missing or a shader fails. The canvas (and its context) stays while the
 * component is on the page, including while Next keeps the page hidden for Back. `className` positions and sizes
 * the box (absolute or relative); the canvas fills it.
 *
 * With `crossfade`, a new picture (a preset, a shape, a palette, an effect, picked or tried) fades in over the last
 * one: the last frame is copied onto a cover that fades once the new design has drawn. A drag passes false, so it
 * changes the picture at once; reduced motion never fades.
 */
export function LiveCanvas({
  design,
  playing,
  className,
  warmOtherLooks = false,
  handle,
  crossfade = false,
  follow = NO_FOLLOW,
}: {
  design: BackgroundDesign;
  playing: boolean;
  className?: string;
  warmOtherLooks?: boolean;
  handle?: Ref<LiveCanvasHandle>;
  crossfade?: boolean;
  /** Pointer-follow: a setting of the page, not of the design. */
  follow?: FollowSettings;
}) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const cover = useRef<HTMLCanvasElement>(null);
  const player = useRef<BackgroundPlayer | null>(null);
  const latest = useRef({ design, playing, crossfade, follow });
  /** The picture the canvas was last given, and whether the cover is holding the one before it. */
  const shown = useRef<{ key: string | null; holding: boolean }>({ key: null, holding: false });
  const webgl = useWebGL2();
  const [status, setStatus] = useState<PlayerStatus>("waiting");
  // A context lost for good can't come back on the same canvas: a new key makes a new canvas.
  const [generation, setGeneration] = useState(0);

  useEffect(() => {
    latest.current = { design, playing, crossfade, follow };
  });

  useImperativeHandle(handle, () => ({
    seek: (phase: number) => player.current?.seek(phase),
    stats: () => player.current?.stats() ?? null,
    phase: () => player.current?.phase ?? 0,
  }));

  useEffect(() => {
    const node = canvas.current;
    if (!node || !webgl) return;
    let lostTimer: ReturnType<typeof setTimeout> | undefined;
    const onStatus = (next: PlayerStatus) => {
      clearTimeout(lostTimer);
      setStatus(next);
      if (next === "lost") lostTimer = setTimeout(() => setGeneration((g) => g + 1), LOST_FOR_GOOD_MS);
    };
    const attached = BackgroundPlayer.attach(node, latest.current.design, { catalog: SITE_CATALOG, onStatus, warmOtherLooks });
    if (!attached) {
      onStatus("failed"); // no context for this canvas (the browser's limit, or a GPU it won't use)
      return;
    }
    player.current = attached;
    shown.current = { key: pictureKey(latest.current.design), holding: false };
    // Starting again on the same canvas (a page shown again): no crossfade is left half done.
    cover.current?.getAnimations().forEach((animation) => animation.cancel());
    if (cover.current) cover.current.style.opacity = "0";
    attached.setFollow(latest.current.follow);
    if (latest.current.playing) attached.play();
    else attached.pause();
    return () => {
      clearTimeout(lostTimer);
      player.current = null;
      attached.detach();
    };
  }, [generation, webgl, warmOtherLooks]);

  useEffect(() => {
    const current = player.current;
    if (!current) return;
    const key = pictureKey(design);
    const fade = cover.current;
    const was = shown.current;
    shown.current = { ...was, key };
    const reduce = matchMedia("(prefers-reduced-motion: reduce)").matches;
    // A new picture: hold the last frame on the cover (unless it already holds an older one) and fade it out
    // once the new design has drawn, whenever its programs are ready.
    if (latest.current.crossfade && !reduce && fade && was.key !== null && key !== was.key && !was.holding) {
      fade.getAnimations().forEach((animation) => animation.cancel());
      if (current.capture(fade)) {
        fade.style.opacity = "1";
        shown.current.holding = true;
        current.whenDrawn(() => {
          shown.current.holding = false;
          fade.style.opacity = "0";
          fade.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 380, easing: "cubic-bezier(0.22, 1, 0.36, 1)" });
        });
      }
    }
    current.set(design);
  }, [design]);

  useEffect(() => {
    if (playing) player.current?.play();
    else player.current?.pause();
  }, [playing]);

  useEffect(() => {
    player.current?.setFollow({ strength: follow.strength, inside: follow.inside, touch: follow.touch });
  }, [follow.strength, follow.inside, follow.touch]);

  const fallback = !webgl || status === "failed";
  return (
    // the design's own CSS still (the one its exported code shows), behind the canvas and instead of it
    <div className={className} style={{ background: designStill(design) }} data-status={fallback ? "fallback" : status}>
      {fallback ? (
        <p role="status" style={FALLBACK_NOTE}>
          {webgl ? "This background couldn’t be drawn here, so you see a still of it in CSS." : "This browser can’t draw live backgrounds, so you see a still of the design in CSS."}
        </p>
      ) : (
        <>
          <canvas key={generation} ref={canvas} aria-hidden="true" style={FILL} />
          <canvas ref={cover} aria-hidden="true" style={COVER} />
        </>
      )}
    </div>
  );
}
