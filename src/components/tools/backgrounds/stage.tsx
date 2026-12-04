"use client";

import type { CSSProperties, KeyboardEvent, PointerEvent } from "react";
import { useEffect, useRef, useSyncExternalStore } from "react";
import type { Design, Frame } from "@/features/tools/backgrounds/mockup-state";
import { isLightPalette, luminance } from "@/features/tools/backgrounds/mockup-state";
import { MockupRenderer, hasWebGL2, queueStill } from "@/features/tools/backgrounds/mockup-renderer";
import styles from "../tools.module.css";

const PLACEMENT_RATIO: Partial<Record<Frame, number>> = { hero: 16 / 9, card: 1.586, phone: 9 / 19.5, xhead: 3, signin: 1.6, desktop: 1.6 };

export function frameRatio(frame: Frame): number | null {
  if (frame === "fill") return null;
  const placement = PLACEMENT_RATIO[frame];
  if (placement) return placement;
  const [w, h] = frame.split(":").map(Number);
  return w / h;
}

const noise = (i: number, seed: number) => {
  const x = Math.sin(i * 12.9898 + seed * 78.233) * 43758.5453;
  return x - Math.floor(x);
};

export const paletteThumb = (cols: string[]): CSSProperties => ({
  background: [
    `radial-gradient(circle at 22% 28%, ${cols[1] ?? cols[0]} 0, transparent 58%)`,
    `radial-gradient(circle at 78% 72%, ${cols[2] ?? cols[0]} 0, transparent 62%)`,
    `radial-gradient(circle at 70% 18%, ${cols[3] ?? cols.at(-1)} 0, transparent 46%)`,
    `linear-gradient(160deg, ${cols[0]}, ${cols.at(-1)})`,
  ].join(", "),
});

/** The stand-in background: soft palette blobs drifting on the first colour. Not the renderer (ticket 03). */
export function StandInBackground({ design, playing }: { design: Design; playing: boolean }) {
  const { cols, size, warp, speed, seed, mirrorX, mirrorY, centre } = design;
  const blobs = [...cols.slice(1), ...cols.slice(1, 3)];
  const grain = design.effects.find((e) => e.id === "grain");
  const vignette = design.effects.find((e) => e.id === "vignette");
  return (
    <div className={styles.standIn} style={{ background: cols[0] }} data-playing={playing}>
      <div
        className={styles.blobs}
        style={{ transform: `translate(${centre[0] * 30}%, ${centre[1] * 30}%) scale(${mirrorX ? -1 : 1}, ${mirrorY ? -1 : 1})` }}
      >
        {blobs.map((col, i) => (
          <span
            key={i}
            style={{
              left: `${(8 + noise(i, seed) * 70).toFixed(2)}%`,
              top: `${(6 + noise(i + 7, seed) * 70).toFixed(2)}%`,
              width: `${((46 + noise(i + 3, seed) * 30) * size).toFixed(2)}%`,
              backgroundImage: `radial-gradient(circle, ${col} 0, ${col}cc 28%, transparent 68%)`,
              animationDuration: `${((14 + i * 3) / Math.max(speed, 0.05)).toFixed(2)}s`,
              animationDelay: `${(-noise(i + 11, seed) * 20).toFixed(2)}s`,
              ["--drift" as string]: `${(8 + warp * 26).toFixed(1)}%`,
            }}
          />
        ))}
      </div>
      {vignette ? <div className={styles.vignette} style={{ opacity: vignette.a }} /> : null}
      {grain ? <div className={styles.grain} style={{ opacity: Math.min(0.9, grain.a * 1.4) }} /> : null}
    </div>
  );
}

const noop = () => () => {};
/** True when the browser can draw the live stand-in; the server assumes it can. */
export const useWebGL2 = () => useSyncExternalStore(noop, hasWebGL2, () => true);

const MAX_PIXELS = 1_600_000;

// What the picture shows; a change to anything else (the frame, the speed) never crossfades.
const pictureKey = (d: Design) => JSON.stringify([d.look, d.cols, d.extra, d.size, d.warp, d.seed, d.mirrorX, d.mirrorY, d.centre, d.effects]);

/**
 * The live stand-in background: our mockup shader, animated, paused off-screen and in hidden tabs. A new
 * design (a preset, shape, palette or effect, picked or tried) crossfades in; `live` edits such as a slider
 * drag change the picture at once.
 */
export function LiveBackground({ design, playing, live = false }: { design: Design; playing: boolean; live?: boolean }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const cover = useRef<HTMLCanvasElement>(null);
  const latest = useRef({ design, playing, live, dirty: true });
  const webgl = useWebGL2();

  useEffect(() => {
    latest.current = { design, playing, live, dirty: true };
  });

  useEffect(() => {
    const node = canvas.current;
    const fade = cover.current;
    const renderer = node && MockupRenderer.create(node);
    if (!node || !fade || !renderer) return;
    // Starting again on the same canvas (see below): no crossfade is left half done.
    fade.getAnimations().forEach((animation) => animation.cancel());
    fade.style.opacity = "0";
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)");
    let shown: Design | null = null; // the design on screen now
    let holding = false; // the cover holds the last picture until the new design has drawn
    let raf = 0;
    let visible = true;
    let time = 4 + design.seed;
    let last = performance.now();
    let size = { w: node.clientWidth, h: node.clientHeight };
    const resize = new ResizeObserver(([entry]) => {
      size = { w: entry.contentRect.width, h: entry.contentRect.height };
      latest.current.dirty = true;
    });
    const seen = new IntersectionObserver(([entry]) => { visible = entry.isIntersecting; });
    resize.observe(node);
    seen.observe(node);
    const frame = (now: number) => {
      raf = requestAnimationFrame(frame);
      const state = latest.current;
      const dt = Math.min(now - last, 100) / 1000;
      last = now;
      if (!visible || document.hidden || !size.w || !size.h) return;
      if (state.playing) time += dt * state.design.speed;
      else if (!state.dirty) return;
      state.dirty = false;
      let dpr = Math.min(window.devicePixelRatio || 1, 1.5);
      const pixels = size.w * size.h * dpr * dpr;
      if (pixels > MAX_PIXELS) dpr *= Math.sqrt(MAX_PIXELS / pixels);
      const width = Math.round(size.w * dpr), height = Math.round(size.h * dpr);
      // A new design: draw the last one once more and copy it onto the cover (the drawing is still readable
      // in this same task), so it can fade away once the new one is on screen.
      if (shown && state.design !== shown && !state.live && !holding && !reduce.matches && pictureKey(shown) !== pictureKey(state.design)) {
        if (renderer.render(shown, time, width, height, dpr) === "drawn") {
          fade.width = width;
          fade.height = height;
          fade.getContext("2d")?.drawImage(node, 0, 0);
          fade.getAnimations().forEach((animation) => animation.cancel());
          fade.style.opacity = "1";
          holding = true;
        }
      }
      // While its programs link, the last frame (or the palette behind the canvas) stays; try again next frame.
      const drawn = renderer.render(state.design, time, width, height, dpr);
      if (drawn === "waiting") {
        state.dirty = true;
        return;
      }
      if (drawn === "drawn") shown = state.design;
      if (holding) {
        holding = false;
        fade.style.opacity = "0";
        if (drawn === "drawn") fade.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 380, easing: "cubic-bezier(0.22, 1, 0.36, 1)" });
      }
    };
    raf = requestAnimationFrame(frame);
    return () => {
      cancelAnimationFrame(raf);
      resize.disconnect();
      seen.disconnect();
      // Leaving a page hides it for Back and stops this, then showing it again starts it on the same canvas,
      // which keeps its renderer; only a canvas that has left the page gives its context back.
      if (!node.isConnected) renderer.destroy();
    };
    // the loop reads the latest design from a ref; it starts once per canvas
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  if (!webgl) return <StandInBackground design={design} playing={playing} />;
  return (
    <>
      <canvas ref={canvas} className={styles.liveCanvas} style={paletteThumb(design.cols)} aria-hidden="true" />
      <canvas ref={cover} className={styles.fadeCover} aria-hidden="true" />
    </>
  );
}

const stillKey = (d: Design) => JSON.stringify([d.look, d.cols, d.size, d.warp, d.extra, d.seed, d.effects]);

/** A still of a design for thumbnails; the palette gradient shows until (or unless) WebGL draws it. */
export function Still({ design, className, width = 240, height = 168 }: { design: Design; className?: string; width?: number; height?: number }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const latest = useRef(design);
  const key = stillKey(design);
  useEffect(() => {
    latest.current = design;
  });
  useEffect(() => {
    if (canvas.current) queueStill(latest.current, canvas.current);
  }, [key]);
  return <canvas ref={canvas} width={width} height={height} className={className} style={paletteThumb(design.cols)} aria-hidden="true" />;
}

function Placement({ frame, ink }: { frame: Frame; ink: string }) {
  const style = { color: ink } as CSSProperties;
  switch (frame) {
    case "hero":
      return (
        <div className={styles.mockHero} style={style}>
          <div className={styles.mockNav}><b>Northwind</b><span>Work</span><span>Studio</span><span>Journal</span></div>
          <div><h3>Make the first screen count.</h3><p>A short line that says what you do.</p></div>
        </div>
      );
    case "card":
      return <div className={styles.mockCard} style={style}><b>Northwind</b><span>4821  ••••  ••••  0274</span></div>;
    case "phone":
      return <div className={styles.mockPhone} style={style}><span>Thursday 4 December</span><b>9:41</b></div>;
    case "xhead":
      return <div className={styles.mockX}><i /></div>;
    case "signin":
      return (
        <div className={styles.mockSignin}>
          <div><b>Welcome back</b><span>Email</span><span>Password</span><em>Sign in</em></div>
        </div>
      );
    case "desktop":
      return <div className={styles.mockDesk} style={style}><div><b>Finder</b><span>File</span><span>Edit</span><span>View</span></div><i /></div>;
    default:
      return null;
  }
}

export function Stage({
  design,
  playing,
  live,
  onCentre,
  onCentreCommit,
}: {
  design: Design;
  playing: boolean;
  /** The design is mid-edit (a slider or colour drag): show each change at once, without a crossfade. */
  live?: boolean;
  onCentre: (centre: [number, number]) => void;
  onCentreCommit: () => void;
}) {
  const area = useRef<HTMLDivElement>(null);
  const box = useRef<HTMLDivElement>(null);
  const dragging = useRef(false);

  // A new frame animates the picture's size; a window or panel resize follows the pointer at once.
  useEffect(() => {
    const node = area.current;
    if (!node) return;
    let settle: ReturnType<typeof setTimeout> | undefined;
    const resize = new ResizeObserver(() => {
      node.setAttribute("data-resizing", "");
      clearTimeout(settle);
      settle = setTimeout(() => node.removeAttribute("data-resizing"), 160);
    });
    resize.observe(node);
    return () => {
      resize.disconnect();
      clearTimeout(settle);
    };
  }, []);
  const ratio = frameRatio(design.frame);
  const ink = isLightPalette(design.cols) || luminance(design.cols[0]) > 0.6 ? "#161616" : "#ffffff";

  const centreFrom = (event: PointerEvent) => {
    const rect = box.current!.getBoundingClientRect();
    const clamp = (v: number) => Math.round(Math.max(-1, Math.min(1, v)) * 100) / 100;
    onCentre([clamp(((event.clientX - rect.left) / rect.width) * 2 - 1), clamp(((event.clientY - rect.top) / rect.height) * 2 - 1)]);
  };
  const onKey = (event: KeyboardEvent) => {
    const step = event.shiftKey ? 0.2 : 0.05;
    const move: Record<string, [number, number]> = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] };
    const delta = move[event.key];
    if (!delta) return;
    event.preventDefault();
    const clamp = (v: number) => Math.round(Math.max(-1, Math.min(1, v)) * 100) / 100;
    onCentre([clamp(design.centre[0] + delta[0]), clamp(design.centre[1] + delta[1])]);
  };

  return (
    <div ref={area} className={styles.stageArea}>
      <div
        ref={box}
        className={styles.stageBox}
        data-stage
        data-fill={ratio === null}
        style={ratio ? ({ ["--ratio" as string]: ratio } as CSSProperties) : undefined}
        onPointerDown={(event) => {
          if (event.button !== 0) return;
          dragging.current = true;
          event.currentTarget.setPointerCapture(event.pointerId);
          centreFrom(event);
        }}
        onPointerMove={(event) => dragging.current && centreFrom(event)}
        onPointerUp={() => {
          if (!dragging.current) return;
          dragging.current = false;
          onCentreCommit();
        }}
        aria-label="Live background preview. Drag or tap to move the centre."
        role="group"
      >
        <LiveBackground design={design} playing={playing} live={live} />
        <Placement frame={design.frame} ink={ink} />
        <button
          type="button"
          className={styles.centreHandle}
          style={{ left: `${50 + design.centre[0] * 50}%`, top: `${50 + design.centre[1] * 50}%`, color: ink }}
          aria-label={`Centre: ${Math.round(design.centre[0] * 100)}, ${Math.round(design.centre[1] * 100)}. Arrow keys move it.`}
          onKeyDown={onKey}
          onKeyUp={(event) => event.key.startsWith("Arrow") && onCentreCommit()}
        />
      </div>
    </div>
  );
}
