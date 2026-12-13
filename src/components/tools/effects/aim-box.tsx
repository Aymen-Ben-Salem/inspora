"use client";

import { type PointerEvent as ReactPointerEvent, useEffect, useRef } from "react";
import type { Framing } from "@/features/tools/effects/design";
import { frameRect } from "@/features/tools/effects/engine/framing";
import { type Aim, clampAim, defaultAim, detailCentre, type ZoomMove, zoomAt, zoomView } from "@/features/tools/effects/export/zoom";
import fx from "./effects.module.css";

// While Video shows, a box on the stage says where the zoom clip's camera ends: drag it to move it, and its corner to
// size it (the smaller the box, the closer the camera goes, 1.5× to 4×). Play runs the move on the stage itself, as
// the clip will, by moving the stage's own pictures: nothing is drawn again.

type Props = {
  aim: Aim;
  onAim: (aim: Aim) => void;
  playing: boolean;
  move: ZoomMove;
  seconds: number;
  onPlayed: () => void;
};

export function AimBox({ aim, onAim, playing, move, seconds, onPlayed }: Props) {
  const box = useRef<HTMLDivElement>(null);
  const drag = useRef<{ kind: "move" | "size"; from: { x: number; y: number }; start: Aim; frame: DOMRect } | null>(null);

  // Play: the stage's canvases follow the camera, then come back
  const played = useRef(onPlayed);
  useEffect(() => {
    played.current = onPlayed;
  });
  useEffect(() => {
    const stage = box.current?.parentElement;
    if (!playing || !stage) return;
    const canvases = [...stage.querySelectorAll<HTMLElement>(`.${fx.stageCanvas}`)];
    const before = canvases.map((c) => [c.style.transform, c.style.transformOrigin] as const);
    const zoom = 1 / aim.w;
    const started = performance.now();
    let frame = 0;
    const step = (now: number) => {
      const t = (now - started) / (seconds * 1000);
      if (t >= 1) {
        played.current();
        return;
      }
      const view = zoomView(aim, zoomAt(move, t, zoom));
      const transform = `scale(${1 / view.w}) translate(${-view.x * 100}%, ${-view.y * 100}%)`;
      for (const c of canvases) {
        c.style.transformOrigin = "0 0";
        c.style.transform = transform;
      }
      frame = requestAnimationFrame(step);
    };
    frame = requestAnimationFrame(step);
    return () => {
      cancelAnimationFrame(frame);
      canvases.forEach((c, i) => {
        c.style.transform = before[i][0];
        c.style.transformOrigin = before[i][1];
      });
    };
  }, [playing, aim, move, seconds]);

  const start = (kind: "move" | "size", event: ReactPointerEvent) => {
    // the box's own drag: the stage under it doesn't pan
    event.stopPropagation();
    if (event.button !== 0) return;
    const frame = box.current?.parentElement?.getBoundingClientRect();
    if (!frame) return;
    (event.currentTarget as HTMLElement).setPointerCapture(event.pointerId);
    drag.current = { kind, from: { x: event.clientX, y: event.clientY }, start: aim, frame };
  };
  const moved = (event: ReactPointerEvent) => {
    const d = drag.current;
    if (!d) return;
    event.stopPropagation();
    const dx = (event.clientX - d.from.x) / d.frame.width, dy = (event.clientY - d.from.y) / d.frame.height;
    if (d.kind === "move") onAim(clampAim({ ...d.start, x: d.start.x + dx, y: d.start.y + dy }));
    // the corner keeps the box's shape (the frame's): it grows by the larger of the two moves
    else onAim(clampAim({ ...d.start, w: d.start.w + Math.max(dx, dy) }));
  };
  const ended = (event: ReactPointerEvent) => {
    if (!drag.current) return;
    event.stopPropagation();
    drag.current = null;
  };
  const key = (event: React.KeyboardEvent) => {
    const step = event.shiftKey ? 0.05 : 0.01;
    const by: Record<string, [number, number]> = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] };
    const move = by[event.key];
    if (move) onAim(clampAim({ ...aim, x: aim.x + move[0], y: aim.y + move[1] }));
    else if (event.key === "+" || event.key === "=") onAim(clampAim({ ...aim, x: aim.x + 0.01, y: aim.y + 0.01, w: aim.w - 0.02 }));
    else if (event.key === "-") onAim(clampAim({ ...aim, x: aim.x - 0.01, y: aim.y - 0.01, w: aim.w + 0.02 }));
    else return;
    event.preventDefault();
    event.stopPropagation();
  };

  return (
    <div
      ref={box}
      className={fx.aimBox}
      data-playing={playing || undefined}
      style={{ left: `${aim.x * 100}%`, top: `${aim.y * 100}%`, width: `${aim.w * 100}%`, height: `${aim.w * 100}%` }}
      role="group"
      tabIndex={0}
      aria-label={`Where the zoom ends: ${(1 / aim.w).toFixed(1)}×. Arrow keys move it, plus and minus zoom.`}
      onPointerDown={(event) => start("move", event)}
      onPointerMove={moved}
      onPointerUp={ended}
      onPointerCancel={ended}
      onKeyDown={key}
    >
      <span className={fx.aimZoom} aria-hidden="true">{(1 / aim.w).toFixed(1)}×</span>
      <span className={fx.aimCorner} aria-hidden="true" onPointerDown={(event) => start("size", event)} onPointerMove={moved} onPointerUp={ended} onPointerCancel={ended} />
    </div>
  );
}

/**
 * Where a clip's box starts: around the part of the picture with the most detail, as the frame shows it. `url` is the
 * picture's small copy; null while it can't be read.
 */
export async function startingAim(url: string, picture: { w: number; h: number }, box: { w: number; h: number }, framing: Framing): Promise<Aim | null> {
  const image = new Image();
  image.crossOrigin = "anonymous";
  image.src = url;
  try {
    await image.decode();
  } catch {
    return null;
  }
  const side = 64;
  const w = image.naturalWidth >= image.naturalHeight ? side : Math.max(8, Math.round((side * image.naturalWidth) / image.naturalHeight));
  const h = image.naturalWidth >= image.naturalHeight ? Math.max(8, Math.round((side * image.naturalHeight) / image.naturalWidth)) : side;
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const g = canvas.getContext("2d", { willReadFrequently: true });
  if (!g) return null;
  g.drawImage(image, 0, 0, w, h);
  let data: Uint8ClampedArray;
  try {
    data = g.getImageData(0, 0, w, h).data;
  } catch {
    return null;
  }
  const grey = new Float32Array(w * h);
  for (let i = 0; i < grey.length; i++) grey[i] = (0.2126 * data[i * 4] + 0.7152 * data[i * 4 + 1] + 0.0722 * data[i * 4 + 2]) / 255;
  const centre = detailCentre(grey, w, h);
  // from the picture's shares to the frame's
  const shown = frameRect(picture, box.w, box.h, framing);
  const clamp01 = (v: number) => Math.min(1, Math.max(0, v));
  return defaultAim({ x: clamp01((centre.x - shown.x) / shown.w), y: clamp01((centre.y - shown.y) / shown.h) });
}
