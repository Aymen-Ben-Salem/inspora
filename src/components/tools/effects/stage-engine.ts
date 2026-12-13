"use client";

import { type RefObject, useEffect, useRef, useState } from "react";
import { type Framing, type Layer, type TextBlock, sameData } from "@/features/tools/effects/design";
import { type Engine, type RenderJob, showFrame, startEngine, type TextBox } from "@/features/tools/effects/engine";
import { drawnKey, renderSize } from "@/features/tools/effects/stage";
import type { EnginePicture } from "./pictures";
import { stageRenderEnded, stageRenderStarted } from "./tiles";

// The stage on the engine (ADR 0001): the engine runs in a worker of its own and sends back finished frames, which a
// `bitmaprenderer` canvas shows. While a drag runs the stage asks for drafts, at half the size; once the hand rests or
// lets go, for the full picture. A new design crossfades in over the last frame; drags, the compare hold and a new
// frame's size show at once. A render that fails shows the picture as it is with words saying why, and a lost GPU
// context draws again when it comes back. The engine sets the text blocks too, and says how it laid each one out, so
// the stage's boxes and handles fit the letters; a font that comes late draws the design again when it lands.

/** The stage's long side at most, in pixels: the size the performance minimums are measured at (ticket 04). */
export const STAGE_MAX_SIDE = 1536;
/** How long a drag rests, or a frame keeps its new size, before the full picture is drawn. */
const SETTLE_MS = 160;
/** How long a full render runs before the stage shows its progress, with Cancel (the spec's "within about 300 ms"). */
const SLOW_MS = 300;
/** A new design's crossfade, as Backgrounds' (live-canvas.tsx). */
const CROSSFADE = { duration: 380, easing: "cubic-bezier(0.22, 1, 0.36, 1)" };

export type StageDraw = {
  /** The picture the design is on. */
  source: EnginePicture | null;
  framing: Framing;
  layers: readonly Layer[];
  texts: readonly TextBlock[];
  /** The picture as it is, with no layers or text (Compare). */
  plain: boolean;
  /** A drag is running: drafts until it rests. */
  live: boolean;
  /** The frame on screen, in CSS pixels. */
  box: { w: number; h: number };
};

type Sent = { drawn: string; plain: boolean; crossfade: boolean; job: RenderJob };

const reduceMotion = () => typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;

/**
 * Draws the design on the stage's canvas through an engine of its own, started with the stage and closed with it.
 * Returns whether a frame is showing, whether the picture is still on its way, the words to show when a picture or a
 * render failed, and why, if so, this device can't run the engine at all; and a slow full render's progress, with
 * ways to cancel it and to draw it again.
 */
export function useStageFrames(canvasRef: RefObject<HTMLCanvasElement | null>, coverRef: RefObject<HTMLCanvasElement | null>, draw: StageDraw, media: string) {
  const engine = useRef<Engine | null>(null);
  const [unsupported, setUnsupported] = useState<string | null>(null);
  const [loaded, setLoaded] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [showing, setShowing] = useState(false);
  // a slow full render's progress (null until it reports any); whether the last one was cancelled, with a draft of
  // its design showing or the design before it; and whether the last slow one finished
  const [work, setWork] = useState<{ progress: number | null } | null>(null);
  const [cancelled, setCancelled] = useState<"draft" | "before" | null>(null);
  const [drew, setDrew] = useState(false);
  // how the engine laid each text block out in the frame on screen, and the fonts it is still without
  const [boxes, setBoxes] = useState<readonly TextBox[]>([]);
  const [missingFonts, setMissingFonts] = useState<readonly string[]>([]);
  const track = useRef({ sent: "", drawn: null as string | null, plain: false, size: "", settleTimer: 0, slowTimer: 0, frame: 0, last: null as Sent | null, resizedAt: 0 });
  const sourceKey = draw.source?.key ?? null;
  const source = useRef(draw.source);
  useEffect(() => {
    source.current = draw.source;
  });

  // The engine starts first, so the effects after this one find it in the same commit.
  useEffect(() => {
    const started = startEngine({ media });
    let live = true;
    engine.current = started;
    started.ready.catch((error: unknown) => live && setUnsupported(error instanceof Error ? error.message : "This browser can’t run Image Effects."));
    return () => {
      live = false;
      engine.current = null;
      started.dispose();
    };
    // the media storage's address is the page's, for the page's life
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // The picture goes to the engine, which checks and decodes it off the page.
  useEffect(() => {
    const picture = source.current;
    const stage = engine.current;
    if (!stage || !picture) return;
    let live = true;
    void stage.setPicture("url" in picture ? { url: picture.url } : { blob: picture.blob }).then((result) => {
      if (!live) return;
      if (result.ok) {
        setLoaded(picture.key);
        setProblem(null);
      } else setProblem(result.message);
    });
    return () => {
      live = false;
    };
  }, [sourceKey]);

  const show = (bitmap: ImageBitmap, sent: Sent) => {
    const canvas = canvasRef.current;
    if (!canvas) return bitmap.close();
    const s = track.current;
    const cover = coverRef.current;
    if (cover && sent.crossfade && s.drawn !== null && s.drawn !== sent.drawn && !sent.plain && !s.plain && canvas.width > 1 && !reduceMotion()) {
      try {
        cover.width = canvas.width;
        cover.height = canvas.height;
        cover.getContext("2d")?.drawImage(canvas, 0, 0);
        for (const animation of cover.getAnimations()) animation.cancel();
        cover.animate([{ opacity: 1 }, { opacity: 0 }], CROSSFADE);
      } catch {
        // a frame that can't be copied comes in without a crossfade
      }
    }
    showFrame(canvas, bitmap);
    s.drawn = sent.drawn;
    s.plain = sent.plain;
    setShowing(true);
  };

  const send = (sent: Sent) => {
    const stage = engine.current;
    if (!stage) return;
    const s = track.current;
    s.last = sent;
    stageRenderStarted();
    const full = sent.job.quality === "full";
    let progress: number | null = null;
    let slow = false;
    clearTimeout(s.slowTimer);
    setWork(null);
    setCancelled(null);
    setDrew(false);
    if (full) {
      s.slowTimer = window.setTimeout(() => {
        slow = true;
        setWork({ progress });
      }, SLOW_MS);
    }
    const onProgress = (value: number) => {
      progress = value;
      if (s.last === sent) setWork((shown) => (shown ? { progress: value } : shown));
    };
    void stage.render(sent.job, full ? onProgress : undefined).then((result) => {
      stageRenderEnded();
      if (s.last === sent) {
        clearTimeout(s.slowTimer);
        setWork(null);
        if (result.status === "cancelled") setCancelled(s.drawn === sent.drawn ? "draft" : "before");
        else if (result.status === "done" && slow) setDrew(true);
      }
      if (result.status === "done") {
        setProblem(null);
        if (!sent.plain) {
          // the same layout keeps its array, so the editor isn't drawn again for it
          setBoxes((was) => (sameData(was, result.texts) ? was : result.texts));
          setMissingFonts((was) => (was.join() === result.missingFonts.join() ? was : result.missingFonts));
        }
        show(result.bitmap, sent);
      } else if (result.status === "failed") {
        setProblem(result.message);
        if (result.still) show(result.still, { ...sent, crossfade: false });
      }
    });
  };

  /** Asks for a render once an animation frame at most; the newest wins, and the same one isn't asked for twice. */
  const request = (sent: Sent, force = false) => {
    const s = track.current;
    const id = `${sent.drawn}|${sent.job.quality}|${sent.job.width}x${sent.job.height}`;
    if (!force && id === s.sent) return;
    s.sent = id;
    cancelAnimationFrame(s.frame);
    s.frame = requestAnimationFrame(() => send(sent));
  };

  // A lost GPU context draws the last design again when it comes back, and a late font when it lands.
  useEffect(() => {
    const stage = engine.current;
    if (!stage) return;
    const again = () => {
      const last = track.current.last;
      if (last) request({ ...last, crossfade: false }, true);
    };
    const offContext = stage.onContext((lost) => !lost && again());
    const offRedraw = stage.onRedraw(again);
    return () => {
      offContext();
      offRedraw();
    };
    // request reads only refs
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const ready = loaded !== null && loaded === sourceKey && draw.box.w > 0 && draw.box.h > 0;
  const drawn = ready ? JSON.stringify([loaded, draw.plain ? null : [drawnKey(draw.layers), draw.texts], draw.framing]) : null;
  const size = renderSize(draw.box, typeof window === "undefined" ? 1 : window.devicePixelRatio, STAGE_MAX_SIDE);

  useEffect(() => {
    if (!ready || !drawn) return;
    const s = track.current;
    const sizeKey = `${size.width}x${size.height}`;
    // a frame that is changing size (a new frame animating, a window being resized) draws drafts until it settles
    if (s.size && sizeKey !== s.size) s.resizedAt = performance.now();
    s.size = sizeKey;
    const resizing = performance.now() - s.resizedAt < SETTLE_MS;
    const job = (quality: RenderJob["quality"]): Sent => ({
      drawn,
      plain: draw.plain,
      crossfade: !draw.live && !resizing,
      job: { quality, width: size.width, height: size.height, framing: draw.framing, layers: draw.plain ? [] : draw.layers, texts: draw.plain ? [] : draw.texts },
    });
    clearTimeout(s.settleTimer);
    if (draw.live || resizing) {
      request(job("draft"));
      // a drag that rests shows the full picture, as letting go does
      s.settleTimer = window.setTimeout(() => request({ ...job("full"), crossfade: false }), SETTLE_MS);
    } else request(job("full"));
    // drawn holds what is drawn; the size and the drag are read with it
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, drawn, size.width, size.height, draw.live]);

  useEffect(() => {
    const s = track.current;
    return () => {
      clearTimeout(s.settleTimer);
      clearTimeout(s.slowTimer);
      cancelAnimationFrame(s.frame);
    };
  }, []);

  /** Stops the slow full render; the stage keeps what it shows, a draft. */
  const cancel = () => engine.current?.cancel();
  /** Draws the cancelled full render again. */
  const drawFull = () => {
    const last = track.current.last;
    if (last) request({ ...last, crossfade: false }, true);
  };

  return { showing, loading: Boolean(sourceKey) && loaded !== sourceKey && !problem && !unsupported, problem, unsupported, work, cancelled, drew, cancel, drawFull, boxes, missingFonts };
}
