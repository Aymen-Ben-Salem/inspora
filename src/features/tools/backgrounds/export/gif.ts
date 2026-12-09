import type { BackgroundDesign } from "../renderer";
import { type ClipPlan, framePhase, gifDelays, noiseFrame } from "./clip";
import { loadPart, yieldToPage } from "../../export/job";
import { type Engine, drawFrame, readPixels, releaseReader, withEngine } from "./engine";
import { PaletteIndex, type Rgb, clipPalette, ditherFrame, ditherSpread } from "./gif-palette";
import { gifComment } from "../../export/metadata";
import { type DeviceLimits, clipSupersample } from "./sizes";

// GIFs: one palette for the whole clip, every frame dithered to it (ordered, so the pattern holds still), delays in
// the hundredths GIF counts in, looping for ever. The encoder (gifenc, MIT) loads only when a GIF is made. Frames
// are drawn without the renderer's own dither: the palette's dither takes its place.

export type GifRequest = {
  design: BackgroundDesign;
  width: number;
  height: number;
  plan: ClipPlan;
  colours: number;
  limits: DeviceLimits;
  /** The credits and the design's link, as the file's comment. */
  comment: string;
};

/** How many frames across the clip the palette is made from. */
const PALETTE_FRAMES = 6;

async function drawGifFrame(engine: Engine, request: GifRequest, index: number, signal?: AbortSignal) {
  const { plan, width, height } = request;
  await drawFrame(engine, request.design, { width, height, phase: framePhase(plan, index), frame: noiseFrame(plan.fps, index), supersample: clipSupersample(width, height, request.limits), dither: 0 }, signal);
  return readPixels(engine);
}

type Palette = { colours: Rgb[]; index: PaletteIndex; spread: number; depth: number };

async function gifPalette(engine: Engine, request: GifRequest, signal?: AbortSignal): Promise<Palette> {
  const count = Math.min(PALETTE_FRAMES, request.plan.frames);
  const samples: Uint8ClampedArray[] = [];
  for (let k = 0; k < count; k++) samples.push((await drawGifFrame(engine, request, Math.floor((k * request.plan.frames) / count), signal)).slice());
  const colours = clipPalette(samples, request.colours);
  return { colours, index: new PaletteIndex(colours), spread: ditherSpread(colours), depth: Math.max(2, Math.ceil(Math.log2(colours.length))) };
}

/** Makes the GIF; `onProgress` hears the share done, 0..1. */
export async function makeGif(request: GifRequest, onProgress: (done: number) => void, signal?: AbortSignal): Promise<Blob> {
  const { GIFEncoder } = await loadPart(() => import("gifenc"));
  return withEngine(async (engine) => {
    try {
      const { plan, width, height } = request;
      const palette = await gifPalette(engine, request, signal);
      const gif = GIFEncoder();
      const delays = gifDelays(plan.frames, plan.fps);
      const indices = new Uint8Array(width * height);
      for (let i = 0; i < plan.frames; i++) {
        signal?.throwIfAborted();
        const rgba = await drawGifFrame(engine, request, i, signal);
        ditherFrame(rgba, width, height, palette.index, palette.spread, indices);
        gif.writeFrame(indices, width, height, { palette: i === 0 ? palette.colours.map((c) => [...c]) : undefined, delay: delays[i] * 10, repeat: 0, colorDepth: palette.depth });
        if (i === 0) gif.stream.writeBytes(gifComment(request.comment));
        onProgress((i + 1) / (plan.frames + 1));
        await yieldToPage();
      }
      gif.finish();
      onProgress(1);
      return new Blob([gif.bytesView() as Uint8Array<ArrayBuffer>], { type: "image/gif" });
    } finally {
      releaseReader();
    }
  });
}

/** What a sample of the GIF measured: the bytes before the frames (header, palette, loop), and a frame's. */
export type GifSample = { header: number; perFrame: number };

/** Makes the palette from the clip, then encodes three frames from across it and measures them. */
export async function sampleGif(request: GifRequest, signal?: AbortSignal): Promise<GifSample> {
  const { GIFEncoder } = await loadPart(() => import("gifenc"));
  return withEngine(async (engine) => {
    try {
      const { plan, width, height } = request;
      const palette = await gifPalette(engine, request, signal);
      const gif = GIFEncoder();
      const indices = new Uint8Array(width * height);
      const picks = [0, Math.floor(plan.frames / 3), Math.floor((2 * plan.frames) / 3)];
      // the first frame writes the header, the palette and the loop before its pixels
      const header = 13 + 3 * (1 << palette.depth) + 19;
      for (const [n, index] of picks.entries()) {
        signal?.throwIfAborted();
        const rgba = await drawGifFrame(engine, request, index, signal);
        ditherFrame(rgba, width, height, palette.index, palette.spread, indices);
        gif.writeFrame(indices, width, height, { palette: n === 0 ? palette.colours.map((c) => [...c]) : undefined, delay: 50, repeat: 0, colorDepth: palette.depth });
        await yieldToPage();
      }
      return { header: header + gifComment(request.comment).length + 1, perFrame: (gif.bytesView().length - header) / picks.length };
    } finally {
      releaseReader();
    }
  });
}

/** About how big a GIF of `frames` frames is. */
export const gifBytes = (sample: GifSample, frames: number) => Math.round(sample.header + sample.perFrame * frames);
