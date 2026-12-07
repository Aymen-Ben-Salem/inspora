"use client";

import type { CSSProperties, KeyboardEvent, PointerEvent, Ref } from "react";
import { useEffect, useImperativeHandle, useRef, useState } from "react";
import type { Design } from "@/features/tools/backgrounds/editor-state";
import { isLightPalette } from "@/features/tools/backgrounds/effects";
import { type Frame, frameRatio } from "@/features/tools/backgrounds/frames";
import { queueStill } from "@/features/tools/backgrounds/renderer";
import { LiveCanvas, type LiveCanvasHandle } from "./live-canvas";
import styles from "../tools.module.css";

// The stage: the design, live, in its frame. Drag or tap it to move the centre (a tap glides there), drag the
// handle, or focus the handle and use the arrow keys; a double tap or double click puts the centre back where its
// preset had it. A placement shows the background where it will live, with neutral text whose colour is chosen
// from the pixels under it.

/** A zone of a placement where text sits, as shares of the frame: x, y, width, height. */
type Zone = readonly [x: number, y: number, width: number, height: number];

/** Where each placement's text sits (the sign-in card and the X header carry their own backgrounds). The centre's
 * handle is read too, wherever it is, so it shows on any picture. */
const TEXT_ZONES: Partial<Record<Frame, Record<string, Zone>>> = {
  hero: { nav: [0.03, 0.02, 0.94, 0.1], headline: [0.04, 0.58, 0.62, 0.34] },
  card: { name: [0.05, 0.05, 0.45, 0.17], number: [0.05, 0.74, 0.75, 0.18] },
  phone: { clock: [0.12, 0.12, 0.76, 0.22] },
  desktop: { menu: [0, 0, 1, 0.06] },
};

/** Text on a lighter area than this (mean sRGB luma, 0..255) is dark; else white. */
const LIGHT_UNDER = 150;
const DARK_INK = "#111111";
const LIGHT_INK = "#ffffff";
/** The width of the still the text colour is read from. */
const MEASURE_WIDTH = 64;

type Inks = Record<string, string>;

/** The text colour for each zone, from the still drawn on `canvas`: dark on light areas, white on dark ones. */
function inksFrom(canvas: HTMLCanvasElement, zones: Record<string, Zone>): Inks | null {
  const g = canvas.getContext("2d", { willReadFrequently: true });
  if (!g) return null;
  const { width, height } = canvas;
  const pixels = g.getImageData(0, 0, width, height).data;
  const inks: Inks = {};
  for (const [name, [zx, zy, zw, zh]] of Object.entries(zones)) {
    const x0 = Math.max(0, Math.min(width - 1, Math.floor(zx * width)));
    const y0 = Math.max(0, Math.min(height - 1, Math.floor(zy * height)));
    const x1 = Math.min(width, Math.max(x0 + 1, Math.ceil((zx + zw) * width)));
    const y1 = Math.min(height, Math.max(y0 + 1, Math.ceil((zy + zh) * height)));
    let sum = 0;
    let n = 0;
    for (let y = y0; y < y1; y++) {
      for (let x = x0; x < x1; x++) {
        const i = (y * width + x) * 4;
        sum += 0.2126 * pixels[i] + 0.7152 * pixels[i + 1] + 0.0722 * pixels[i + 2];
        n++;
      }
    }
    inks[name] = n && sum / n > LIGHT_UNDER ? DARK_INK : LIGHT_INK;
  }
  return inks;
}

function Placement({ frame, inks, fallback }: { frame: Frame; inks: Inks; fallback: string }) {
  const ink = (zone: string): CSSProperties => ({ color: inks[zone] ?? fallback });
  switch (frame) {
    case "hero":
      return (
        <div className={styles.mockHero}>
          <div className={styles.mockNav} style={ink("nav")}><b>Northwind</b><span>Work</span><span>Studio</span><span>Journal</span></div>
          <div style={ink("headline")}><h3>Make the first screen count.</h3><p>A short line that says what you do.</p></div>
        </div>
      );
    case "card":
      return (
        <div className={styles.mockCard}>
          <b style={ink("name")}>Northwind</b>
          <span style={ink("number")}>4821  ••••  ••••  0274</span>
        </div>
      );
    case "phone":
      return <div className={styles.mockPhone} style={ink("clock")}><span>Thursday 4 December</span><b>9:41</b></div>;
    case "xhead":
      return <div className={styles.mockX}><i /></div>;
    case "signin":
      return (
        <div className={styles.mockSignin}>
          <div><b>Welcome back</b><span>Email</span><span>Password</span><em>Sign in</em></div>
        </div>
      );
    case "desktop":
      return <div className={styles.mockDesk} style={ink("menu")}><div><b>Finder</b><span>File</span><span>Edit</span><span>View</span></div><i /></div>;
    default:
      return null;
  }
}

const clampUnit = (v: number) => Math.max(-1, Math.min(1, v));
/** The centre is kept to a thousandth, as links carry it. */
const settle = (v: number) => Math.round(clampUnit(v) * 1000) / 1000 + 0;
const easeOutCubic = (t: number) => 1 - (1 - t) ** 3;
/** A tap glides the centre there in this long. */
const GLIDE_MS = 300;
/** Two taps this close in time (and place) put the centre back home. */
const DOUBLE_TAP_MS = 320;
const DOUBLE_TAP_PX = 30;
/** A press that moves further than this is a drag, not a tap. */
const TAP_SLOP_PX = 6;

/** What the editor reads from the stage: where the loop is now (an export starts there). */
export type StageHandle = { phase(): number };

type Press = { id: number; grab: [number, number]; x: number; y: number; moved: boolean; onHandle: boolean };
type Glide = { from: [number, number]; to: [number, number]; start: number; raf: number; then: (() => void) | null };

export function Stage({
  design,
  playing,
  live,
  follow,
  home,
  onCentre,
  onCentreCommit,
  controls,
  onShape,
}: {
  design: Design;
  playing: boolean;
  /** The design is mid-edit (a slider, a colour, the centre): show each change at once, without a crossfade. */
  live?: boolean;
  /** Pointer-follow's strength, 0..1 (0 off). */
  follow: number;
  /** Where a double tap puts the centre: the preset's own, as the mirror shows it. */
  home: readonly [number, number];
  /** A move of the centre; `live` ones are part of a drag, landed by onCentreCommit. */
  onCentre: (centre: [number, number], live: boolean) => void;
  onCentreCommit: () => void;
  /** Read by the editor: where the loop is now. */
  controls?: Ref<StageHandle>;
  /** The picture's shape on screen, width over height, whenever it changes (Fill exports take it). */
  onShape?: (ratio: number) => void;
}) {
  const area = useRef<HTMLDivElement>(null);
  const box = useRef<HTMLDivElement>(null);
  const handle = useRef<HTMLButtonElement>(null);
  const canvas = useRef<LiveCanvasHandle>(null);
  const measure = useRef<HTMLCanvasElement>(null);
  const press = useRef<Press | null>(null);
  const glide = useRef<Glide | null>(null);
  const lastTap = useRef<{ time: number; x: number; y: number } | null>(null);
  const pendingCommit = useRef<ReturnType<typeof setTimeout>>(undefined);
  const latest = useRef({ centre: design.centre, home, onCentre, onCentreCommit, onShape });
  const [dragging, setDragging] = useState(false);
  const [measured, setMeasured] = useState<{ key: string; inks: Inks } | null>(null);

  useEffect(() => {
    latest.current = { centre: design.centre, home, onCentre, onCentreCommit, onShape };
  });

  useImperativeHandle(controls, () => ({ phase: () => canvas.current?.phase() ?? 0 }), []);

  // The picture's shape, to a thousandth, for exports at Fill.
  useEffect(() => {
    const node = box.current;
    if (!node) return;
    let last = 0;
    const measure = new ResizeObserver(() => {
      if (!node.clientWidth || !node.clientHeight) return;
      const ratio = Math.round((node.clientWidth / node.clientHeight) * 1000) / 1000;
      if (ratio === last) return;
      last = ratio;
      latest.current.onShape?.(ratio);
    });
    measure.observe(node);
    return () => measure.disconnect();
  }, []);

  // A new frame animates the picture's size; a window or panel resize follows the pointer at once.
  useEffect(() => {
    const node = area.current;
    if (!node) return;
    let settleTimer: ReturnType<typeof setTimeout> | undefined;
    const resize = new ResizeObserver(() => {
      node.setAttribute("data-resizing", "");
      clearTimeout(settleTimer);
      settleTimer = setTimeout(() => node.removeAttribute("data-resizing"), 160);
    });
    resize.observe(node);
    return () => {
      resize.disconnect();
      clearTimeout(settleTimer);
    };
  }, []);

  // Leaving the page mid-glide: the glide stops, and what it moved lands.
  useEffect(
    () => () => {
      if (glide.current) cancelAnimationFrame(glide.current.raf);
      glide.current = null;
      if (pendingCommit.current !== undefined) {
        clearTimeout(pendingCommit.current);
        pendingCommit.current = undefined;
        latest.current.onCentreCommit();
      }
    },
    [],
  );

  const ratio = frameRatio(design.frame);
  // The text's and the handle's colour is read from a small still of the picture under them, a moment after the
  // picture (or the frame) changes.
  const measureKey = JSON.stringify([design.frame, design.look, design.colours, design.size, design.warp, design.extra, design.seed, design.centre, design.mirror, design.effects]);
  useEffect(() => {
    const node = measure.current;
    const stage = box.current;
    if (!node || !stage) return;
    const timer = setTimeout(() => {
      const shape = ratio ?? (stage.clientWidth && stage.clientHeight ? stage.clientWidth / stage.clientHeight : 16 / 9);
      node.width = MEASURE_WIDTH;
      node.height = Math.max(8, Math.round(MEASURE_WIDTH / shape));
      const [cx, cy] = design.centre;
      const zones: Record<string, Zone> = { ...TEXT_ZONES[design.frame], centre: [(cx + 1) / 2 - 0.04, (cy + 1) / 2 - 0.04 * shape, 0.08, 0.08 * shape] };
      queueStill(design, node, canvas.current?.phase() ?? 0, {}, () => {
        const inks = inksFrom(node, zones);
        if (inks) setMeasured({ key: measureKey, inks });
      });
    }, 120);
    return () => clearTimeout(timer);
    // measureKey holds everything the still shows
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [measureKey]);
  // Until it is read (and without WebGL), the palette's lightness decides.
  const fallbackInk = isLightPalette(design.colours) ? DARK_INK : LIGHT_INK;
  const inks = measured?.key === measureKey ? measured.inks : (measured?.inks ?? {});

  const pointAt = (clientX: number, clientY: number, grab: readonly [number, number] = [0, 0]): [number, number] => {
    const rect = box.current!.getBoundingClientRect();
    return [settle(((clientX - rect.left) / rect.width) * 2 - 1 - grab[0]), settle(((clientY - rect.top) / rect.height) * 2 - 1 - grab[1])];
  };

  const stopGlide = () => {
    if (glide.current) cancelAnimationFrame(glide.current.raf);
    glide.current = null;
  };
  const clearPending = () => {
    clearTimeout(pendingCommit.current);
    pendingCommit.current = undefined;
  };
  /** Moves the centre to `to`, gliding there unless motion is reduced; `then` runs once it's there. */
  const glideTo = (to: [number, number], then: (() => void) | null) => {
    stopGlide();
    if (matchMedia("(prefers-reduced-motion: reduce)").matches) {
      latest.current.onCentre(to, true);
      then?.();
      return;
    }
    const from: [number, number] = [latest.current.centre[0], latest.current.centre[1]];
    const step = (now: number) => {
      const current = glide.current;
      if (!current) return;
      // A frame's time can come from just before the press.
      const t = Math.max(0, Math.min(1, (now - current.start) / GLIDE_MS));
      const e = easeOutCubic(t);
      latest.current.onCentre([settle(current.from[0] + (current.to[0] - current.from[0]) * e), settle(current.from[1] + (current.to[1] - current.from[1]) * e)], true);
      if (t < 1) {
        current.raf = requestAnimationFrame(step);
        return;
      }
      glide.current = null;
      current.then?.();
    };
    glide.current = { from, to, start: performance.now(), raf: requestAnimationFrame(step), then };
  };

  const onPointerDown = (event: PointerEvent<HTMLDivElement>) => {
    if (press.current || event.button !== 0 || !box.current) return; // one finger at a time
    clearPending();
    const onHandle = event.target === handle.current;
    const at = pointAt(event.clientX, event.clientY);
    // The handle keeps where it was grabbed; the picture's centre comes to the pointer.
    const grab: [number, number] = onHandle ? [at[0] - latest.current.centre[0], at[1] - latest.current.centre[1]] : [0, 0];
    press.current = { id: event.pointerId, grab, x: event.clientX, y: event.clientY, moved: false, onHandle };
    event.currentTarget.setPointerCapture(event.pointerId);
    setDragging(true);
    if (!onHandle) glideTo(at, null);
  };

  const onPointerMove = (event: PointerEvent<HTMLDivElement>) => {
    const current = press.current;
    if (!current || event.pointerId !== current.id) return;
    if (!current.moved && Math.hypot(event.clientX - current.x, event.clientY - current.y) > TAP_SLOP_PX) current.moved = true;
    const at = pointAt(event.clientX, event.clientY, current.grab);
    // Mid-glide, the glide heads for the pointer and catches it up; after it, the centre follows exactly.
    if (glide.current) glide.current.to = at;
    else latest.current.onCentre(at, true);
  };

  const onPointerEnd = (event: PointerEvent<HTMLDivElement>) => {
    const current = press.current;
    if (!current || event.pointerId !== current.id) return;
    press.current = null;
    setDragging(false);
    const land = () => latest.current.onCentreCommit();
    if (current.moved || event.type === "pointercancel") {
      lastTap.current = null;
      if (glide.current) glide.current.then = land;
      else land();
      return;
    }
    // A tap, on the picture or on the handle (a first tap's glide soon brings the handle under the finger). A second
    // one soon after, near the first, puts the centre back home; the first tap's glide and the way home then land
    // as one step.
    const tap = { time: performance.now(), x: event.clientX, y: event.clientY };
    const previous = lastTap.current;
    if (previous && tap.time - previous.time < DOUBLE_TAP_MS && Math.hypot(tap.x - previous.x, tap.y - previous.y) < DOUBLE_TAP_PX) {
      lastTap.current = null;
      glideTo([latest.current.home[0], latest.current.home[1]], land);
      return;
    }
    lastTap.current = tap;
    const later = () => {
      pendingCommit.current = setTimeout(() => {
        pendingCommit.current = undefined;
        land();
      }, DOUBLE_TAP_MS);
    };
    if (glide.current) glide.current.then = later;
    else later();
  };

  const onKey = (event: KeyboardEvent) => {
    if (event.key === "Home") {
      event.preventDefault();
      glideTo([latest.current.home[0], latest.current.home[1]], () => latest.current.onCentreCommit());
      return;
    }
    const step = event.shiftKey ? 0.2 : 0.05;
    const move: Record<string, [number, number]> = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] };
    const delta = move[event.key];
    if (!delta) return;
    event.preventDefault();
    stopGlide();
    onCentre([settle(design.centre[0] + delta[0]), settle(design.centre[1] + delta[1])], true);
  };

  const label = (v: number) => Math.round(v * 100);
  return (
    <div ref={area} className={styles.stageArea}>
      <div
        ref={box}
        className={styles.stageBox}
        data-stage
        data-press-closes-picker
        data-fill={ratio === null}
        data-dragging={dragging || undefined}
        style={ratio ? ({ ["--ratio" as string]: ratio } as CSSProperties) : undefined}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerEnd}
        onPointerCancel={onPointerEnd}
        aria-label="Live background preview. Drag or tap to move the centre; double tap to put it back."
        role="group"
      >
        <LiveCanvas
          design={design}
          playing={playing}
          className={styles.liveCanvas}
          warmOtherLooks
          crossfade={!live && !dragging}
          follow={{ strength: dragging ? 0 : follow, inside: true, touch: false }}
          handle={canvas}
        />
        <Placement frame={design.frame} inks={inks} fallback={fallbackInk} />
        <button
          ref={handle}
          type="button"
          className={styles.centreHandle}
          style={{ left: `${50 + design.centre[0] * 50}%`, top: `${50 + design.centre[1] * 50}%`, color: inks.centre ?? fallbackInk }}
          aria-label={`Centre: ${label(design.centre[0])}, ${label(design.centre[1])}. Arrow keys move it; Home puts it back.`}
          onKeyDown={onKey}
          onKeyUp={(event) => event.key.startsWith("Arrow") && onCentreCommit()}
          onBlur={onCentreCommit}
        />
        <canvas ref={measure} hidden aria-hidden="true" />
      </div>
    </div>
  );
}
