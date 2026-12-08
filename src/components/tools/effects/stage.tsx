"use client";

import { type CSSProperties, type KeyboardEvent as ReactKeyboardEvent, type PointerEvent as ReactPointerEvent, type ReactNode, useEffect, useLayoutEffect, useRef, useState } from "react";
import { type Design, type Framing, type Mask, MASK_LEVELS, SPLIT_GAP, type TextBlock, clampFraming, clampText, frameRatio, paintMask, splitParts } from "@/features/tools/effects/design";
import styles from "../tools.module.css";
import { type Picture, fontStack, renderDesign } from "./render";
import fx from "./effects.module.css";

/** What a press on the picture does: frame it, paint the picked layer's mask, or move its spot. */
export type StageTool = { kind: "frame" } | { kind: "paint"; layer: string; brush: number; erase: boolean } | { kind: "spot"; layer: string };

type Props = {
  design: Design;
  picture: Picture | null;
  /** The picture's size, for Original. */
  pictureSize: { w: number; h: number };
  /** Draw the picture as it is (Compare). */
  plain: boolean;
  /** A drag is running: a quicker draft. */
  draft: boolean;
  tool: StageTool;
  selectedText: string | null;
  onSelectText: (id: string | null) => void;
  onText: (id: string, patch: Partial<TextBlock>, live: boolean) => void;
  onEditText: (id: string) => void;
  onFraming: (framing: Framing, live: boolean) => void;
  /** A change to a layer's mask, worked out from the mask as it is when it applies. */
  onMask: (layer: string, change: (mask: Mask) => Mask, live: boolean) => void;
  onCommit: () => void;
  onShape: (ratio: number) => void;
  children?: ReactNode;
};

const SNAP = 0.015;
const MAX_SIDE = 1600;

/** The stage: the design drawn at the screen's sharpness, the frame animated to its shape, and what you can grab on it. */
export function Stage({ design, picture, pictureSize, plain, draft, tool, selectedText, onSelectText, onText, onEditText, onFraming, onMask, onCommit, onShape, children }: Props) {
  const area = useRef<HTMLDivElement>(null);
  const box = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const [size, setSize] = useState({ w: 0, h: 0 });
  const [areaRatio, setAreaRatio] = useState(16 / 9);
  const [guides, setGuides] = useState<{ x: boolean; y: boolean }>({ x: false, y: false });
  const [cursor, setCursor] = useState<{ x: number; y: number } | null>(null);
  const ratio = frameRatio(design.frame, pictureSize) ?? areaRatio;
  const latest = useRef({ design, onFraming, onMask, onText, tool });
  useLayoutEffect(() => {
    latest.current = { design, onFraming, onMask, onText, tool };
  });

  // The space on screen (Fill takes its shape) and the frame's size in CSS pixels.
  useEffect(() => {
    const a = area.current;
    const b = box.current;
    if (!a || !b) return;
    const observer = new ResizeObserver(() => {
      const { width, height } = a.getBoundingClientRect();
      if (width && height) setAreaRatio(width / height);
      const r = b.getBoundingClientRect();
      setSize({ w: r.width, h: r.height });
    });
    observer.observe(a);
    observer.observe(b);
    return () => observer.disconnect();
  }, []);
  useEffect(() => onShape(ratio), [ratio, onShape]);

  // Drawn once a frame at most; while a drag runs, at half the sharpness.
  useEffect(() => {
    const node = canvas.current;
    if (!node || !picture || !size.w || !size.h) return;
    const frame = requestAnimationFrame(() => {
      const dpr = Math.min(2, window.devicePixelRatio || 1) * (draft ? 0.5 : 1);
      const k = Math.min(dpr, MAX_SIDE / Math.max(size.w, size.h));
      const w = Math.max(1, Math.round(size.w * k));
      const h = Math.max(1, Math.round(size.h * k));
      if (node.width !== w || node.height !== h) Object.assign(node, { width: w, height: h });
      renderDesign(node, picture, design, { plain });
    });
    return () => cancelAnimationFrame(frame);
  }, [picture, design, plain, draft, size]);

  // ---------- framing, mask painting and the spot: one pointer drags, two pinch ----------
  const pointers = useRef(new Map<number, { x: number; y: number }>());
  const gesture = useRef<{ kind: "pan" | "pinch" | "paint" | "spot"; start: Framing; from: { x: number; y: number }; distance: number; moved: boolean } | null>(null);
  const local = (event: { clientX: number; clientY: number }) => {
    const r = box.current!.getBoundingClientRect();
    return { x: (event.clientX - r.left) / r.width, y: (event.clientY - r.top) / r.height };
  };
  const picturePixels = (framing: Framing) => {
    const cover = Math.max(size.w / pictureSize.w, size.h / pictureSize.h) * framing.zoom;
    return { w: pictureSize.w * cover, h: pictureSize.h * cover };
  };
  // A stroke lays the brush along the way from the last point, so a quick one leaves no gaps.
  const paintAt = (from: { x: number; y: number }, to: { x: number; y: number }, live: boolean) => {
    const t = latest.current.tool;
    if (t.kind !== "paint") return;
    const steps = Math.max(1, Math.ceil(Math.hypot(to.x - from.x, to.y - from.y) / (t.brush * 0.4)));
    const level = t.erase ? 0 : MASK_LEVELS - 1;
    const aspect = size.w && size.h ? size.w / size.h : 1;
    latest.current.onMask(t.layer, (mask) => {
      let paint = mask.paint;
      for (let i = 1; i <= steps; i++) paint = paintMask(paint, from.x + ((to.x - from.x) * i) / steps, from.y + ((to.y - from.y) * i) / steps, t.brush, level, undefined, aspect);
      return { ...mask, paint };
    }, live);
  };
  const spotAt = (point: { x: number; y: number }) => {
    const t = latest.current.tool;
    if (t.kind !== "spot") return;
    const x = Math.min(1, Math.max(0, point.x));
    const y = Math.min(1, Math.max(0, point.y));
    latest.current.onMask(t.layer, (mask) => ({ ...mask, spot: { ...mask.spot, x, y } }), true);
  };

  const onPointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.button !== 0 && event.pointerType === "mouse") return;
    box.current?.setPointerCapture(event.pointerId);
    pointers.current.set(event.pointerId, { x: event.clientX, y: event.clientY });
    const t = latest.current.tool;
    if (pointers.current.size === 2) {
      const [a, b] = [...pointers.current.values()];
      gesture.current = { kind: "pinch", start: latest.current.design.framing, from: { x: 0, y: 0 }, distance: Math.hypot(a.x - b.x, a.y - b.y), moved: false };
      return;
    }
    onSelectText(null);
    const point = local(event);
    if (t.kind === "paint") {
      gesture.current = { kind: "paint", start: latest.current.design.framing, from: point, distance: 0, moved: true };
      paintAt(point, point, true);
    } else if (t.kind === "spot") {
      gesture.current = { kind: "spot", start: latest.current.design.framing, from: point, distance: 0, moved: true };
      spotAt(point);
    } else gesture.current = { kind: "pan", start: latest.current.design.framing, from: { x: event.clientX, y: event.clientY }, distance: 0, moved: false };
  };
  const onPointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (latest.current.tool.kind === "paint" && event.pointerType !== "touch") setCursor(local(event));
    if (!pointers.current.has(event.pointerId)) return;
    pointers.current.set(event.pointerId, { x: event.clientX, y: event.clientY });
    const g = gesture.current;
    if (!g) return;
    if (g.kind === "pinch" && pointers.current.size >= 2) {
      const [a, b] = [...pointers.current.values()];
      const zoom = g.start.zoom * (Math.hypot(a.x - b.x, a.y - b.y) / (g.distance || 1));
      g.moved = true;
      latest.current.onFraming(clampFraming({ ...g.start, zoom }), true);
    } else if (g.kind === "pan") {
      const dx = event.clientX - g.from.x;
      const dy = event.clientY - g.from.y;
      if (!g.moved && Math.hypot(dx, dy) < 3) return;
      g.moved = true;
      const px = picturePixels(g.start);
      latest.current.onFraming(clampFraming({ ...g.start, x: g.start.x - dx / px.w, y: g.start.y - dy / px.h }), true);
    } else if (g.kind === "paint") {
      const point = local(event);
      paintAt(g.from, point, true);
      g.from = point;
    }
    else if (g.kind === "spot") spotAt(local(event));
  };
  const onPointerUp = (event: ReactPointerEvent<HTMLDivElement>) => {
    pointers.current.delete(event.pointerId);
    if (pointers.current.size) return;
    if (gesture.current?.moved) onCommit();
    gesture.current = null;
  };
  // the wheel zooms about the frame's centre; a double click centres the picture again
  useEffect(() => {
    const node = box.current;
    if (!node) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const onWheel = (event: WheelEvent) => {
      event.preventDefault();
      const framing = latest.current.design.framing;
      latest.current.onFraming(clampFraming({ ...framing, zoom: framing.zoom * Math.exp(-event.deltaY * 0.0015) }), true);
      clearTimeout(timer);
      timer = setTimeout(onCommit, 250);
    };
    node.addEventListener("wheel", onWheel, { passive: false });
    return () => {
      node.removeEventListener("wheel", onWheel);
      clearTimeout(timer);
    };
  }, [onCommit]);

  // ---------- text blocks: move with guides and snapping, resize, rotate ----------
  const textDrag = useRef<{ id: string; kind: "move" | "width" | "size" | "turn"; start: TextBlock; from: { x: number; y: number }; moved: boolean } | null>(null);
  const startText = (event: ReactPointerEvent<HTMLElement>, text: TextBlock, kind: "move" | "width" | "size" | "turn") => {
    if (event.button !== 0 && event.pointerType === "mouse") return;
    event.stopPropagation();
    (event.currentTarget as HTMLElement).setPointerCapture(event.pointerId);
    onSelectText(text.id);
    textDrag.current = { id: text.id, kind, start: text, from: local(event), moved: false };
  };
  const moveText = (event: ReactPointerEvent<HTMLElement>) => {
    const drag = textDrag.current;
    if (!drag) return;
    const point = local(event);
    const s = drag.start;
    let patch: Partial<TextBlock> = {};
    if (drag.kind === "move") {
      let x = s.x + point.x - drag.from.x;
      let y = s.y + point.y - drag.from.y;
      if (!drag.moved && Math.hypot((point.x - drag.from.x) * size.w, (point.y - drag.from.y) * size.h) < 3) return;
      const snapX = Math.abs(x - 0.5) < SNAP;
      const snapY = Math.abs(y - 0.5) < SNAP;
      if (snapX) x = 0.5;
      if (snapY) y = 0.5;
      setGuides({ x: snapX, y: snapY });
      patch = { x, y };
    } else if (drag.kind === "width") {
      patch = { width: Math.abs(point.x - s.x) * 2 };
    } else if (drag.kind === "size") {
      const before = Math.hypot((drag.from.x - s.x) * size.w, (drag.from.y - s.y) * size.h) || 1;
      const now = Math.hypot((point.x - s.x) * size.w, (point.y - s.y) * size.h);
      patch = { size: s.size * (now / before), width: s.width * (now / before) };
    } else {
      let angle = (Math.atan2((point.y - s.y) * size.h, (point.x - s.x) * size.w) * 180) / Math.PI + 90;
      const nearest = Math.round(angle / 45) * 45;
      if (event.shiftKey) angle = Math.round(angle / 15) * 15;
      else if (Math.abs(angle - nearest) < 4) angle = nearest;
      patch = { rotate: angle };
    }
    drag.moved = true;
    onText(drag.id, patch, true);
  };
  const endText = () => {
    if (textDrag.current?.moved) onCommit();
    textDrag.current = null;
    setGuides({ x: false, y: false });
  };
  const nudgeText = (event: ReactKeyboardEvent<HTMLElement>, text: TextBlock) => {
    const step = (event.shiftKey ? 10 : 1) / Math.max(size.w, 1);
    const move = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] }[event.key];
    if (move) {
      event.preventDefault();
      event.stopPropagation();
      onText(text.id, clampText({ ...text, x: text.x + move[0], y: text.y + move[1] * (size.w / Math.max(size.h, 1)) }), false);
    } else if (event.key === "Enter") {
      event.preventDefault();
      onEditText(text.id);
    }
  };

  const parts = splitParts(design.frame);
  const picked = tool.kind === "spot" ? design.layers.find((l) => l.id === tool.layer) : undefined;
  const brush = tool.kind === "paint" ? tool.brush : 0;
  return (
    <div ref={area} className={styles.stageArea}>
      <div
        ref={box}
        className={`${styles.stageBox} ${fx.stageBox}`}
        data-fill={design.frame === "fill" || undefined}
        data-tool={tool.kind}
        style={{ "--ratio": ratio } as CSSProperties}
        data-press-closes-picker
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerUp}
        onPointerLeave={() => setCursor(null)}
        onDoubleClick={() => tool.kind === "frame" && onFraming({ x: 0, y: 0, zoom: 1 }, false)}
      >
        <canvas ref={canvas} className={fx.stageCanvas} aria-hidden="true" />
        {!picture ? <span className={fx.loading} aria-hidden="true" /> : null}
        {parts
          ? Array.from({ length: parts - 1 }, (_, i) => {
              const part = 1 / (parts + (parts - 1) * SPLIT_GAP);
              return <i key={i} className={fx.seam} style={{ left: `${((i + 1) * part + i * part * SPLIT_GAP) * 100}%`, width: `${part * SPLIT_GAP * 100}%` }} aria-hidden="true" />;
            })
          : null}
        {guides.x ? <i className={fx.guide} data-axis="x" aria-hidden="true" /> : null}
        {guides.y ? <i className={fx.guide} data-axis="y" aria-hidden="true" /> : null}
        {!plain
          ? design.texts.map((text) => {
              const selected = selectedText === text.id;
              return (
                <div
                  key={text.id}
                  className={fx.textBox}
                  data-selected={selected || undefined}
                  data-placement={text.placement}
                  role="button"
                  tabIndex={0}
                  aria-label={`Text block: ${text.text || "empty"}. Drag to move, arrow keys to nudge, Enter to edit, Delete to remove`}
                  aria-pressed={selected}
                  style={{
                    left: `${text.x * 100}%`,
                    top: `${text.y * 100}%`,
                    width: `${text.width * 100}%`,
                    transform: `translate(-50%, -50%) rotate(${text.rotate}deg)`,
                    fontFamily: fontStack(text),
                    fontWeight: text.weight,
                    fontSize: `${text.size * size.h}px`,
                    letterSpacing: `${text.spacing}em`,
                    lineHeight: text.line,
                    textAlign: text.align,
                    color: text.colour,
                    opacity: text.placement === "over" ? text.opacity : 1,
                  }}
                  onPointerDown={(e) => startText(e, text, "move")}
                  onPointerMove={moveText}
                  onPointerUp={endText}
                  onPointerCancel={endText}
                  onDoubleClick={(e) => { e.stopPropagation(); onEditText(text.id); }}
                  onFocus={() => onSelectText(text.id)}
                  onKeyDown={(e) => nudgeText(e, text)}
                >
                  <span className={fx.textWords}>{text.text || " "}</span>
                  {selected ? (
                    <>
                      <span className={fx.handle} data-at="w" onPointerDown={(e) => startText(e, text, "width")} onPointerMove={moveText} onPointerUp={endText} aria-hidden="true" />
                      <span className={fx.handle} data-at="e" onPointerDown={(e) => startText(e, text, "width")} onPointerMove={moveText} onPointerUp={endText} aria-hidden="true" />
                      <span className={fx.handle} data-at="se" onPointerDown={(e) => startText(e, text, "size")} onPointerMove={moveText} onPointerUp={endText} aria-hidden="true" />
                      <span className={fx.turn} onPointerDown={(e) => startText(e, text, "turn")} onPointerMove={moveText} onPointerUp={endText} aria-hidden="true" />
                    </>
                  ) : null}
                </div>
              );
            })
          : null}
        {picked && picked.mask.kind === "spot" ? (
          <i className={fx.spot} style={{ left: `${picked.mask.spot.x * 100}%`, top: `${picked.mask.spot.y * 100}%`, width: `${picked.mask.spot.r * Math.max(size.w, size.h) * 2}px`, height: `${picked.mask.spot.r * Math.max(size.w, size.h) * 2}px` }} aria-hidden="true" />
        ) : null}
        {cursor && tool.kind === "paint" ? (
          <i className={fx.brush} data-erase={tool.erase || undefined} style={{ left: `${cursor.x * 100}%`, top: `${cursor.y * 100}%`, width: `${brush * Math.max(size.w, size.h) * 2}px`, height: `${brush * Math.max(size.w, size.h) * 2}px` }} aria-hidden="true" />
        ) : null}
        {children}
      </div>
    </div>
  );
}
