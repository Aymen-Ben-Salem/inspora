"use client";

import { type CSSProperties, type KeyboardEvent as ReactKeyboardEvent, type PointerEvent as ReactPointerEvent, type ReactNode, useEffect, useLayoutEffect, useRef, useState } from "react";
import { type Design, type Framing, type Mask, type Point, type Stroke, type TextBlock, CENTRED, clampText, frameRatio, splitParts } from "@/features/tools/effects/design";
import { fitFraming, panFraming, splitSeams, spotRadius, stillTransform, zoomFraming } from "@/features/tools/effects/stage";
import type { TextBox } from "@/features/tools/effects/engine";
import { fontById } from "@/features/tools/effects/text/fonts";
import { estimateBox, snapText, turnedShare } from "@/features/tools/effects/text/layout";
import { lookCss } from "@/features/tools/effects/text/look";
import styles from "../tools.module.css";
import { fontStack } from "./fonts";
import { useStageFrames } from "./stage-engine";
import type { EnginePicture } from "./pictures";
import fx from "./effects.module.css";

/** What a press on the picture does: frame it, paint the picked layer's mask, or move its spot. */
export type StageTool = { kind: "frame" } | { kind: "paint"; layer: string; brush: number; erase: boolean } | { kind: "spot"; layer: string };

type Props = {
  design: Design;
  /** The picture as the engine takes it, and its address to show as it is where the engine can't run. */
  source: EnginePicture | null;
  still: string | null;
  /** The picture's size, for Original. */
  pictureSize: { w: number; h: number };
  /** The media storage's address: the engine loads the text fonts from there. */
  media: string;
  /** How the engine laid the text blocks out, as each frame comes: the panel places blocks with it. */
  onBoxes?: (boxes: readonly TextBox[]) => void;
  /** Draw the picture as it is (Compare). */
  plain: boolean;
  /** A drag is running: drafts until it rests. */
  live: boolean;
  tool: StageTool;
  selectedText: string | null;
  onSelectText: (id: string | null) => void;
  onText: (id: string, patch: Partial<TextBlock>, live: boolean) => void;
  onEditText: (id: string) => void;
  onFraming: (framing: Framing, live: boolean) => void;
  /** A change to a layer's mask (its spot), as part of a drag. */
  onMask: (layer: string, mask: Partial<Mask>) => void;
  /** A brush stroke on a layer's painted mask. */
  onStroke: (layer: string, stroke: Stroke) => void;
  onCommit: () => void;
  /** Takes back the drag running: a pinch while painting takes the stroke back. */
  onCancel: () => void;
  onShape: (ratio: number) => void;
  children?: ReactNode;
};

const ARROWS: Partial<Record<string, readonly [number, number]>> = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };

/** The stage: the design drawn by the engine, the frame animated to its shape, and what you can grab on it. */
export function Stage({ design, source, still, pictureSize, media, onBoxes, plain, live, tool, selectedText, onSelectText, onText, onEditText, onFraming, onMask, onStroke, onCommit, onCancel, onShape, children }: Props) {
  const area = useRef<HTMLDivElement>(null);
  const box = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const cover = useRef<HTMLCanvasElement>(null);
  const [size, setSize] = useState({ w: 0, h: 0 });
  const [areaRatio, setAreaRatio] = useState(16 / 9);
  // the lines a dragged text block holds to, as shares of the frame
  const [guides, setGuides] = useState<{ x: number | null; y: number | null }>({ x: null, y: null });
  // the brush's ring where the pointer is, and whether Alt is held, which erases as in his build
  const [cursor, setCursor] = useState<(Point & { alt: boolean }) | null>(null);
  const ratio = frameRatio(design.frame, pictureSize) ?? areaRatio;
  // the framing as this frame's shape shows it: the design keeps what another frame allows
  const framing = fitFraming(design.framing, size, pictureSize);
  const latest = useRef({ design, framing, pictureSize, onFraming, onMask, onStroke, onText, onCancel, tool, size });
  useLayoutEffect(() => {
    latest.current = { design, framing, pictureSize, onFraming, onMask, onStroke, onText, onCancel, tool, size };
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

  // where this device can't run the engine, the stage shows the picture as it is, with words saying why
  const { showing, loading, problem, unsupported, work, cancelled, drew, cancel, drawFull, boxes, missingFonts } = useStageFrames(
    canvas,
    cover,
    { source, framing, layers: design.layers, texts: design.texts, plain, live, box: size },
    media,
  );
  useEffect(() => onBoxes?.(boxes), [boxes, onBoxes]);
  /** A block's box as the engine last laid it out, or a guess until it has. */
  const boxOf = (text: TextBlock) => boxes.find((b) => b.id === text.id) ?? estimateBox(text);

  // ---------- framing, mask painting and the spot: one pointer drags, two pinch ----------
  const pointers = useRef(new Map<number, Point>());
  const gesture = useRef<{ kind: "pan" | "pinch" | "paint" | "spot"; start: Framing; from: Point; distance: number; moved: boolean } | null>(null);
  const local = (event: { clientX: number; clientY: number }): Point => {
    const r = box.current!.getBoundingClientRect();
    return { x: (event.clientX - r.left) / r.width, y: (event.clientY - r.top) / r.height };
  };
  const aspect = () => {
    const { w, h } = latest.current.size;
    return w && h ? w / h : 1;
  };
  /** A stroke of the brush; Alt held erases, whatever the panel says. */
  const paintAt = (from: Point, to: Point, alt: boolean) => {
    const t = latest.current.tool;
    if (t.kind === "paint") latest.current.onStroke(t.layer, { from, to, brush: t.brush, erase: t.erase || alt, aspect: aspect() });
  };
  const spotAt = (point: Point) => {
    const t = latest.current.tool;
    const layer = t.kind === "spot" ? latest.current.design.layers.find((l) => l.id === t.layer) : undefined;
    if (!layer) return;
    latest.current.onMask(layer.id, { spot: { ...layer.mask.spot, x: Math.min(1, Math.max(0, point.x)), y: Math.min(1, Math.max(0, point.y)) } });
  };

  const onPointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.button !== 0 && event.pointerType === "mouse") return;
    box.current?.setPointerCapture(event.pointerId);
    pointers.current.set(event.pointerId, { x: event.clientX, y: event.clientY });
    const t = latest.current.tool;
    if (pointers.current.size === 2) {
      // a second finger pinches the picture; one that comes down while painting takes the stroke back
      if (gesture.current?.kind === "paint") latest.current.onCancel();
      const [a, b] = [...pointers.current.values()];
      gesture.current = { kind: "pinch", start: latest.current.framing, from: { x: 0, y: 0 }, distance: Math.hypot(a.x - b.x, a.y - b.y), moved: false };
      return;
    }
    if (pointers.current.size > 2) return;
    onSelectText(null);
    const point = local(event);
    if (t.kind === "paint") {
      gesture.current = { kind: "paint", start: latest.current.framing, from: point, distance: 0, moved: true };
      paintAt(point, point, event.altKey);
    } else if (t.kind === "spot") {
      gesture.current = { kind: "spot", start: latest.current.framing, from: point, distance: 0, moved: true };
      spotAt(point);
    } else gesture.current = { kind: "pan", start: latest.current.framing, from: { x: event.clientX, y: event.clientY }, distance: 0, moved: false };
  };
  const onPointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (latest.current.tool.kind === "paint" && event.pointerType !== "touch") setCursor({ ...local(event), alt: event.altKey });
    if (!pointers.current.has(event.pointerId)) return;
    pointers.current.set(event.pointerId, { x: event.clientX, y: event.clientY });
    const g = gesture.current;
    if (!g) return;
    if (g.kind === "pinch" && pointers.current.size >= 2) {
      const [a, b] = [...pointers.current.values()];
      g.moved = true;
      latest.current.onFraming(zoomFraming(g.start, Math.hypot(a.x - b.x, a.y - b.y) / (g.distance || 1), latest.current.size, latest.current.pictureSize), true);
    } else if (g.kind === "pan") {
      const dx = event.clientX - g.from.x;
      const dy = event.clientY - g.from.y;
      if (!g.moved && Math.hypot(dx, dy) < 3) return;
      g.moved = true;
      latest.current.onFraming(panFraming(g.start, dx, dy, latest.current.size, pictureSize), true);
    } else if (g.kind === "paint") {
      const point = local(event);
      paintAt(g.from, point, event.altKey);
      g.from = point;
    } else if (g.kind === "spot") spotAt(local(event));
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
      latest.current.onFraming(zoomFraming(latest.current.framing, Math.exp(-event.deltaY * 0.0015), latest.current.size, latest.current.pictureSize), true);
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
  const textDrag = useRef<{ id: string; kind: "move" | "width" | "size" | "turn"; start: TextBlock; from: Point; moved: boolean } | null>(null);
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
      const at = { x: s.x + point.x - drag.from.x, y: s.y + point.y - drag.from.y };
      if (!drag.moved && Math.hypot((point.x - drag.from.x) * size.w, (point.y - drag.from.y) * size.h) < 3) return;
      if (event.ctrlKey || event.metaKey) {
        // held, Ctrl or ⌘ moves it freely
        setGuides({ x: null, y: null });
        patch = at;
      } else {
        const aspect = size.w / Math.max(size.h, 1);
        const others = design.texts.filter((t) => t.id !== s.id && t.text.trim()).map((t) => ({ x: t.x, y: t.y, half: turnedShare(boxOf(t), t.rotate, aspect) }));
        const snapped = snapText(at, turnedShare(boxOf(s), s.rotate, aspect), others, { width: size.w, height: size.h });
        setGuides(snapped.guides);
        patch = { x: snapped.x, y: snapped.y };
      }
    } else if (drag.kind === "width") {
      // along the block's own width, however it is turned
      const a = (s.rotate * Math.PI) / 180;
      const along = (point.x - s.x) * size.w * Math.cos(a) + (point.y - s.y) * size.h * Math.sin(a);
      patch = { width: (Math.abs(along) * 2) / Math.max(size.w, 1) };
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
    setGuides({ x: null, y: null });
  };
  // the arrows on a text block move it a pixel (Shift: ten); one hold is one step, as a drag is
  const nudging = useRef(false);
  const nudgeText = (event: ReactKeyboardEvent<HTMLElement>, text: TextBlock) => {
    const step = (event.shiftKey ? 10 : 1) / Math.max(size.w, 1);
    const move = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] }[event.key];
    if (move) {
      event.preventDefault();
      event.stopPropagation();
      const moved = clampText({ ...text, x: text.x + move[0], y: text.y + move[1] * (size.w / Math.max(size.h, 1)) });
      onText(text.id, { x: moved.x, y: moved.y }, true);
      nudging.current = true;
    } else if (event.key === "Enter") {
      event.preventDefault();
      onEditText(text.id);
    }
  };

  const endNudge = () => {
    if (!nudging.current) return;
    nudging.current = false;
    onCommit();
  };

  // ---------- the keys on the focused picture: arrows move it, or the spot being placed; one hold is one step ----------
  const keyHeld = useRef(false);
  const onStageKey = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    const move = ARROWS[event.key];
    if (event.target !== event.currentTarget || !move || event.altKey || event.metaKey || event.ctrlKey) return;
    event.preventDefault();
    const share = event.shiftKey ? 0.1 : 0.02;
    const layer = tool.kind === "spot" ? design.layers.find((l) => l.id === tool.layer) : undefined;
    if (layer) onMask(layer.id, { spot: { ...layer.mask.spot, x: Math.min(1, Math.max(0, layer.mask.spot.x + move[0] * share)), y: Math.min(1, Math.max(0, layer.mask.spot.y + move[1] * share)) } });
    else onFraming(panFraming(framing, move[0] * share * size.w, move[1] * share * size.h, size, pictureSize), true);
    keyHeld.current = true;
  };
  const endStageKey = () => {
    if (!keyHeld.current) return;
    keyHeld.current = false;
    onCommit();
  };
  const stageLabel =
    tool.kind === "spot"
      ? "Picture: arrow keys move the spot, Shift and arrows by more"
      : "Picture: arrow keys move it in its frame, Shift and arrows by more, plus and minus zoom, 0 centres it";

  const parts = splitParts(design.frame);
  const picked = tool.kind === "spot" ? design.layers.find((l) => l.id === tool.layer) : undefined;
  const brush = tool.kind === "paint" ? tool.brush : 0;
  const spot = picked && picked.mask.kind === "spot" ? spotRadius(picked.mask.spot.r, size) * 2 : 0;
  const fontsLate = missingFonts.length ? `${missingFonts.map((id) => fontById(id)?.family ?? id).join(", ")} hasn’t loaded yet, so ${missingFonts.length > 1 ? "their" : "its"} text shows in a stand-in font for now.` : null;
  const message = unsupported ?? problem ?? fontsLate;
  // cancelled before a draft of the design was shown, the picture is the design as it was before the change
  const cancelledText = cancelled === "draft" ? "Cancelled: this is a draft." : "Cancelled: this shows the design before your last change.";
  return (
    <div ref={area} className={styles.stageArea}>
      <div
        ref={box}
        className={`${styles.stageBox} ${fx.stageBox}`}
        data-fill={design.frame === "fill" || undefined}
        data-tool={tool.kind}
        aria-busy={loading || undefined}
        style={{ "--ratio": ratio } as CSSProperties}
        tabIndex={0}
        role="application"
        aria-label={stageLabel}
        onKeyDown={onStageKey}
        onKeyUp={(event) => ARROWS[event.key] && endStageKey()}
        onBlur={(event) => event.target === event.currentTarget && endStageKey()}
        data-press-closes-picker
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerUp}
        onPointerLeave={() => setCursor(null)}
        onDoubleClick={() => tool.kind === "frame" && onFraming(CENTRED, false)}
      >
        {unsupported && still ? (
          // this device can't run the engine: the picture as it is
          // eslint-disable-next-line @next/next/no-img-element
          <img className={fx.stageStill} src={still} alt="" style={{ transform: stillTransform(framing, size, pictureSize) }} />
        ) : (
          <>
            <canvas ref={canvas} className={fx.stageCanvas} data-loading={(loading && showing) || undefined} aria-hidden="true" />
            <canvas ref={cover} className={`${fx.stageCanvas} ${fx.stageCover}`} aria-hidden="true" />
          </>
        )}
        {!showing && !unsupported ? <span className={fx.loading} aria-hidden="true" /> : null}
        {parts ? splitSeams(parts).map((seam, i) => <i key={i} className={fx.seam} style={{ left: `${seam.left * 100}%`, width: `${seam.width * 100}%` }} aria-hidden="true" />) : null}
        {guides.x !== null ? <i className={fx.guide} data-axis="x" style={{ left: `${guides.x * 100}%` }} aria-hidden="true" /> : null}
        {guides.y !== null ? <i className={fx.guide} data-axis="y" style={{ top: `${guides.y * 100}%` }} aria-hidden="true" /> : null}
        {!plain
          ? design.texts.map((text) => {
              const selected = selectedText === text.id;
              // the engine sets the letters; the box is laid out as it laid them out. Where the engine can't run,
              // the page sets them itself, over the picture as it is
              const box = boxOf(text);
              const look = unsupported ? lookCss(text, text.size * size.h) : null;
              return (
                <div
                  key={text.id}
                  data-text={text.id}
                  className={fx.textBox}
                  data-selected={selected || undefined}
                  data-placement={text.placement}
                  data-drawn={unsupported ? "page" : "engine"}
                  role="button"
                  tabIndex={0}
                  aria-label={`Text block: ${text.text || "empty"}. Drag to move, arrow keys to nudge, Enter to edit, Delete to remove`}
                  aria-pressed={selected}
                  style={{
                    left: `${text.x * 100}%`,
                    top: `${text.y * 100}%`,
                    width: `${box.width * 100}%`,
                    height: unsupported ? undefined : `${box.height * 100}%`,
                    transform: `translate(-50%, -50%) rotate(${text.rotate}deg)`,
                    ...(unsupported
                      ? {
                          fontFamily: fontStack(text),
                          fontWeight: text.weight,
                          fontSize: `${text.size * size.h}px`,
                          letterSpacing: `${text.spacing}em`,
                          lineHeight: text.line,
                          textAlign: text.align,
                          color: text.colour,
                          opacity: text.opacity,
                          ...look?.box,
                        }
                      : {}),
                  }}
                  onPointerDown={(e) => startText(e, text, "move")}
                  onPointerMove={moveText}
                  onPointerUp={endText}
                  onPointerCancel={endText}
                  onDoubleClick={(e) => { e.stopPropagation(); onEditText(text.id); }}
                  onFocus={() => onSelectText(text.id)}
                  onKeyDown={(e) => nudgeText(e, text)}
                  onKeyUp={(e) => {
                    if (!ARROWS[e.key]) return;
                    e.stopPropagation();
                    endNudge();
                  }}
                  onBlur={endNudge}
                >
                  {look ? <span className={fx.textWords} style={look.words}>{text.text || " "}</span> : null}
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
        {picked && spot ? <i className={fx.spot} style={{ left: `${picked.mask.spot.x * 100}%`, top: `${picked.mask.spot.y * 100}%`, width: `${spot}px`, height: `${spot}px` }} aria-hidden="true" /> : null}
        {cursor && tool.kind === "paint" ? (
          <i className={fx.brush} data-erase={tool.erase || cursor.alt || undefined} style={{ left: `${cursor.x * 100}%`, top: `${cursor.y * 100}%`, width: `${brush * Math.max(size.w, size.h) * 2}px`, height: `${brush * Math.max(size.w, size.h) * 2}px` }} aria-hidden="true" />
        ) : null}
        {message ? <p className={fx.stageProblem} role="status">{message}</p> : null}
        {/* the slow render said as it starts and as it ends, not at every percent */}
        <p className={styles.srOnly} role="status">{work ? "Drawing the full picture…" : cancelled ? cancelledText : drew ? "Drew the full picture." : ""}</p>
        {work || cancelled ? (
          // a slow full render: its progress and Cancel; cancelled, the stage keeps what it shows
          <div className={fx.stageWork} onPointerDown={(event) => event.stopPropagation()}>
            {work ? (
              <>
                <span>{work.progress === null ? "Drawing the full picture…" : `Drawing the full picture · ${Math.round(work.progress * 100)}%`}</span>
                <button type="button" onClick={cancel}>Cancel</button>
                {work.progress !== null ? (
                  <span className={fx.stageWorkBar} role="progressbar" aria-label="Full picture" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(work.progress * 100)}>
                    <i style={{ width: `${work.progress * 100}%` }} />
                  </span>
                ) : null}
              </>
            ) : (
              <>
                <span>{cancelledText}</span>
                <button type="button" onClick={drawFull}>Draw in full</button>
              </>
            )}
          </div>
        ) : null}
        {children}
      </div>
    </div>
  );
}
