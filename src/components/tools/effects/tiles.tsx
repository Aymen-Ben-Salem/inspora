"use client";

import { useEffect, useRef } from "react";
import { CENTRED, type Layer } from "@/features/tools/effects/design";
import { type Engine, startEngine } from "@/features/tools/effects/engine";
import { frameRect } from "@/features/tools/effects/engine/framing";
import { busiestSpot, CENTRE_SPOT, type LoupeSpot, loupeOffset, loupeRender, SPOT_GRID_WIDTH } from "@/features/tools/effects/loupe";
import { drawnKey } from "@/features/tools/effects/stage";
import { type EnginePicture, loadImage } from "./pictures";

// The small pictures of effects and presets: the effect browser's and the presets' tiles, each on a library picture of its own, the
// layers' thumbnails, Variations and saved designs. A second engine of their own draws them, so they never touch the
// stage's picture or its cache. One tile at a time, in idle time, the tiles on screen first, and never while the stage
// is busy: a drag, or a render on its way. What it has drawn it keeps, so a tile shown twice (Favourites and its
// category) or shown again (a tab opened again) draws at once. With nothing left to draw for a while, the engine
// closes: open, it holds about 130 MB of GPU memory on a laptop (checks/05/memory.cjs), and a phone has little to spare
// (ADR 0001). The next tile opens it again.

/** A picture to draw tiles on: a library picture by its address, or one of yours, which stays on this device. */
type TileJob = { key: string; source: EnginePicture; layers: readonly Layer[]; width: number; height: number; loupe: boolean };

/** How many drawn tiles are kept: every effect and preset at two sizes, and more. */
const KEPT = 320;
/** How long after the stage's last render or touch tiles wait before drawing. */
const STAGE_QUIET_MS = 250;
/** How long the engine stays open with no tile to draw: past a pause in editing or browsing, not between tabs. */
const IDLE_CLOSE_MS = 10_000;

const drawn = new Map<string, ImageBitmap>();
const waiting = new Map<HTMLCanvasElement, TileJob>();
const onScreen = new Set<HTMLCanvasElement>();
const failed = new Set<string>();
let engine: Engine | null = null;
let unsupported = false;
let picture: string | null = null;
let pumping = false;
let closing: ReturnType<typeof setTimeout> | undefined;
let stageRenders = 0;
let stageQuietAt = 0;

/** Nothing left to draw: the engine closes after a while, unless a tile comes first. */
function closeLater() {
  clearTimeout(closing);
  closing = setTimeout(() => {
    if (pumping || !engine) return;
    engine.dispose();
    engine = null;
    picture = null;
  }, IDLE_CLOSE_MS);
}

/** The stage starts a render: tiles wait until it is done and the stage has been quiet a moment. */
export function stageRenderStarted() {
  stageRenders++;
  stageQuietAt = performance.now() + STAGE_QUIET_MS;
}
export function stageRenderEnded() {
  stageRenders = Math.max(0, stageRenders - 1);
  stageQuietAt = performance.now() + STAGE_QUIET_MS;
}

const stageBusy = () => stageRenders > 0 || performance.now() < stageQuietAt;

function idle(run: () => void, wait = 0) {
  const go = () => (typeof requestIdleCallback === "function" ? requestIdleCallback(run, { timeout: 1000 }) : setTimeout(run, 40));
  if (wait) setTimeout(go, wait);
  else go();
}

const keepDrawn = (key: string, bitmap: ImageBitmap) => {
  drawn.set(key, bitmap);
  for (const [old, kept] of drawn) {
    if (drawn.size <= KEPT) break;
    drawn.delete(old);
    kept.close();
  }
};

/** Where each picture's close-up goes, by the picture and the tile's shape: worked out once (`features/tools/effects/loupe.ts`). */
const spots = new Map<string, Promise<LoupeSpot>>();

/** The busiest window of the tile's picture, framed as the tile frames it; the middle where it can't be read. */
function spotFor(job: TileJob): Promise<LoupeSpot> {
  const aspect = job.width / job.height, key = `${job.source.key}|${aspect.toFixed(3)}`;
  let spot = spots.get(key);
  if (!spot) {
    spot = (async () => {
      const image = "url" in job.source ? await loadImage(job.source.url) : await createImageBitmap(job.source.blob);
      try {
        const size = image instanceof HTMLImageElement ? { w: image.naturalWidth, h: image.naturalHeight } : { w: image.width, h: image.height };
        const width = SPOT_GRID_WIDTH, height = Math.max(1, Math.round(width / aspect));
        const shown = frameRect(size, width, height, CENTRED);
        const grid = document.createElement("canvas");
        grid.width = width;
        grid.height = height;
        const context = grid.getContext("2d", { willReadFrequently: true });
        if (!context) return CENTRE_SPOT;
        context.drawImage(image, shown.x * size.w, shown.y * size.h, shown.w * size.w, shown.h * size.h, 0, 0, width, height);
        return busiestSpot(context.getImageData(0, 0, width, height).data, width, height);
      } finally {
        if (!(image instanceof HTMLImageElement)) image.close();
      }
    })().catch(() => CENTRE_SPOT);
    spots.set(key, spot);
  }
  return spot;
}

/** Paints a picture over the tile's canvas: one of another shape covers it, as the engine frames one. */
function paint(canvas: HTMLCanvasElement, image: CanvasImageSource, size: { width: number; height: number }, job: TileJob) {
  if (canvas.width !== job.width) canvas.width = job.width;
  if (canvas.height !== job.height) canvas.height = job.height;
  const context = canvas.getContext("2d");
  if (!context) return;
  const shown = frameRect({ w: size.width, h: size.height }, job.width, job.height, CENTRED);
  context.drawImage(image, shown.x * size.width, shown.y * size.height, shown.w * size.width, shown.h * size.height, 0, 0, job.width, job.height);
}

/** Where this device can't run the engine, a tile shows its picture as it is. */
async function paintPlain(canvas: HTMLCanvasElement, job: TileJob) {
  try {
    if ("url" in job.source) {
      const image = await loadImage(job.source.url);
      if (waiting.get(canvas)?.key === job.key) paint(canvas, image, { width: image.naturalWidth, height: image.naturalHeight }, job);
    } else {
      const bitmap = await createImageBitmap(job.source.blob);
      if (waiting.get(canvas)?.key === job.key) paint(canvas, bitmap, bitmap, job);
      bitmap.close();
    }
  } catch {
    // a picture that can't be read leaves its tile empty
  }
  if (waiting.get(canvas)?.key === job.key) waiting.delete(canvas);
}

/** The next tile to draw: one on screen first, on the picture the engine has if one is. */
function nextJob(): TileJob | null {
  let best: TileJob | null = null;
  let bestScore = -1;
  for (const [canvas, job] of waiting) {
    const score = (onScreen.has(canvas) ? 2 : 0) + (job.source.key === picture ? 1 : 0);
    if (score > bestScore) {
      best = job;
      bestScore = score;
      if (score === 3) break;
    }
  }
  return best;
}

/** Hands a drawn tile to every canvas waiting for it. */
function deliver(key: string) {
  const bitmap = drawn.get(key);
  for (const [canvas, job] of waiting) {
    if (job.key !== key) continue;
    waiting.delete(canvas);
    if (bitmap) paint(canvas, bitmap, bitmap, job);
  }
}

async function drawOne(job: TileJob) {
  const tiles = (engine ??= startEngine());
  try {
    await tiles.ready;
  } catch {
    unsupported = true;
    for (const [canvas, waitingJob] of waiting) void paintPlain(canvas, waitingJob);
    return;
  }
  if (picture !== job.source.key) {
    const result = await tiles.setPicture("url" in job.source ? { url: job.source.url } : { blob: job.source.blob });
    if (!result.ok) {
      // a picture that can't be drawn on leaves its tiles empty
      failed.add(job.source.key);
      picture = null;
      for (const [canvas, waitingJob] of waiting) if (waitingJob.source.key === job.source.key) waiting.delete(canvas);
      return;
    }
    picture = job.source.key;
  }
  // a close-up draws the whole frame bigger, then keeps the busiest window at the tile's size
  const size = job.loupe ? loupeRender(job.width, job.height) : { width: job.width, height: job.height };
  const result = await tiles.render({ quality: "full", ...size, framing: CENTRED, layers: job.layers });
  if (result.status === "done" && job.loupe) {
    const at = loupeOffset(result.bitmap, job.width, job.height, await spotFor(job));
    try {
      keepDrawn(job.key, await createImageBitmap(result.bitmap, at.x, at.y, job.width, job.height));
    } finally {
      result.bitmap.close();
    }
  } else if (result.status === "done") keepDrawn(job.key, result.bitmap);
  else if (result.status === "failed") result.still?.close();
  if (result.status !== "superseded" && result.status !== "cancelled") {
    deliver(job.key);
    // a failed tile isn't tried again until something about it changes
    for (const [canvas, waitingJob] of waiting) if (waitingJob.key === job.key) waiting.delete(canvas);
  }
}

function pump() {
  if (stageBusy()) return idle(pump, STAGE_QUIET_MS);
  const job = nextJob();
  if (!job) {
    pumping = false;
    closeLater();
    return;
  }
  drawOne(job).then(
    () => idle(pump),
    () => {
      for (const [canvas, waitingJob] of waiting) if (waitingJob.key === job.key) waiting.delete(canvas);
      idle(pump);
    },
  );
}

function want(canvas: HTMLCanvasElement, job: TileJob) {
  const kept = drawn.get(job.key);
  if (kept) {
    // used again: the newest in the kept list
    drawn.delete(job.key);
    drawn.set(job.key, kept);
    waiting.delete(canvas);
    return paint(canvas, kept, kept, job);
  }
  if (failed.has(job.source.key)) return;
  waiting.set(canvas, job);
  if (unsupported) return void paintPlain(canvas, job);
  if (!pumping) {
    pumping = true;
    clearTimeout(closing);
    idle(pump);
  }
}

/** A tile's key: its picture, its size and what its layers draw (their ids aside). */
const tileKey = (source: EnginePicture, layers: readonly Layer[], width: number, height: number, loupe: boolean) => `${source.key}|${width}x${height}${loupe ? "|loupe" : ""}|${drawnKey(layers)}`;

/**
 * Layers as a still: `layers` drawn on `source`, `width` × `height` CSS pixels at the screen's sharpness (up to
 * twice). It draws when the engine has a moment, the tiles on screen first, and again when what it shows changes.
 * With `loupe`, it shows a close-up of the picture's busiest part, so fine marks read.
 */
export function Tile({ source, layers, className, width, height, loupe = false }: { source: EnginePicture | null; layers: readonly Layer[]; className?: string; width: number; height: number; loupe?: boolean }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const latest = useRef({ source, layers });
  useEffect(() => {
    latest.current = { source, layers };
  });
  const key = source ? tileKey(source, layers, width, height, loupe) : null;

  // whether the tile is on screen (or about to be): those draw first
  useEffect(() => {
    const node = canvas.current;
    if (!node || typeof IntersectionObserver !== "function") return;
    const observer = new IntersectionObserver((entries) => {
      for (const entry of entries) {
        if (entry.isIntersecting) onScreen.add(node);
        else onScreen.delete(node);
      }
    }, { rootMargin: "160px" });
    observer.observe(node);
    return () => {
      observer.disconnect();
      onScreen.delete(node);
    };
  }, []);

  // the key holds everything the tile shows, its picture's key included
  useEffect(() => {
    const node = canvas.current;
    const { source: picture, layers: drawn } = latest.current;
    if (!node || !picture || !key) return;
    const sharp = Math.min(2, window.devicePixelRatio || 1);
    want(node, { key: `${key}@${sharp}`, source: picture, layers: drawn, width: Math.round(width * sharp), height: Math.round(height * sharp), loupe });
    return () => {
      waiting.delete(node);
    };
  }, [key, width, height, loupe]);

  return <canvas ref={canvas} width={width} height={height} className={className} aria-hidden="true" />;
}
