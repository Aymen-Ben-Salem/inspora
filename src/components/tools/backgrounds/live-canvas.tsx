"use client";

import type { CSSProperties, Ref } from "react";
import { useEffect, useImperativeHandle, useRef, useState, useSyncExternalStore } from "react";
import type { EffectModule } from "@/features/tools/backgrounds/effects";
import { BackgroundPlayer, supportsWebGL2, type BackgroundDesign, type PlayerStats, type PlayerStatus } from "@/features/tools/backgrounds/renderer";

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

export type LiveCanvasHandle = { seek(phase: number): void; stats(): PlayerStats | null };

/** How long a dropped context may stay away before the canvas is replaced (a browser may never give it back). */
const LOST_FOR_GOOD_MS = 3000;

/**
 * A live background: the renderer's player on a canvas, with the palette in CSS behind it until the first frame
 * and instead of it where WebGL2 is missing or a shader fails. The canvas (and its context) stays while the
 * component is on the page, including while Next keeps the page hidden for Back. `className` positions and sizes
 * the box (absolute or relative); the canvas fills it. `effects`, the effects list to draw with (the improved
 * effects sheet's), is fixed for the canvas's life.
 */
export function LiveCanvas({
  design,
  playing,
  className,
  warmOtherLooks = false,
  effects,
  handle,
}: {
  design: BackgroundDesign;
  playing: boolean;
  className?: string;
  warmOtherLooks?: boolean;
  effects?: readonly EffectModule[];
  handle?: Ref<LiveCanvasHandle>;
}) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const player = useRef<BackgroundPlayer | null>(null);
  const latest = useRef({ design, playing });
  const webgl = useWebGL2();
  const [status, setStatus] = useState<PlayerStatus>("waiting");
  // A context lost for good can't come back on the same canvas: a new key makes a new canvas.
  const [generation, setGeneration] = useState(0);

  useEffect(() => {
    latest.current = { design, playing };
  });

  useImperativeHandle(handle, () => ({
    seek: (phase: number) => player.current?.seek(phase),
    stats: () => player.current?.stats() ?? null,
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
    const attached = BackgroundPlayer.attach(node, latest.current.design, { onStatus, warmOtherLooks, effects });
    if (!attached) {
      onStatus("failed"); // no context for this canvas (the browser's limit, or a GPU it won't use)
      return;
    }
    player.current = attached;
    if (latest.current.playing) attached.play();
    else attached.pause();
    return () => {
      clearTimeout(lostTimer);
      player.current = null;
      attached.detach();
    };
  }, [generation, webgl, warmOtherLooks, effects]);

  useEffect(() => {
    player.current?.set(design);
  }, [design]);

  useEffect(() => {
    if (playing) player.current?.play();
    else player.current?.pause();
  }, [playing]);

  const fallback = !webgl || status === "failed";
  return (
    <div className={className} style={cssStill(design.colours)} data-status={fallback ? "fallback" : status}>
      {fallback ? (
        <p role="status" style={FALLBACK_NOTE}>
          {webgl ? "This background couldn’t be drawn here, so you see a still of its colours." : "This browser can’t draw live backgrounds, so you see a still of the colours."}
        </p>
      ) : (
        <canvas key={generation} ref={canvas} aria-hidden="true" style={{ position: "absolute", inset: 0, width: "100%", height: "100%", display: "block" }} />
      )}
    </div>
  );
}
