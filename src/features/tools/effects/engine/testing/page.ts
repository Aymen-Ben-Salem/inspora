import { CENTRED, DEFAULT_MASK, newLayer } from "../../design";
import dither from "../../effects/dither";
import focus from "../../effects/focus";
import glass from "../../effects/glass";
import halftone from "../../effects/halftone";
import paint from "../../effects/paint";
import { effectById, type Tone } from "../../table";
import { createEngine, type Engine } from "../client";
import { layerColours } from "../colour";
import type { Effect } from "../effect";
import { frameRect } from "../framing";
import { compose, type Placement } from "../gpu/compose";
import { Gpu, type Surface } from "../gpu/gpu";
import { sample } from "../gpu/passes";
import type { RenderResult } from "../protocol";
import { post } from "../gpu/tone";
import { drawRibbons, lines } from "../helpers/lines";
import { type JobSpec, jobOf } from "./jobs";
import { settleValues } from "../values";

// The browser side of the GPU tests (testing/browser.ts serves it to headless Chromium): the engine's modules, run
// on a WebGL2 canvas in the page or through the real worker. Tests drive it with page.evaluate.

const EFFECTS: Record<string, Effect> = { halftone, dither, paint, reeded: glass, focus };

const toBase64 = (bytes: Uint8Array) => {
  let s = "";
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
};

let shared: { gpu: Gpu; card: Surface } | null = null;

/** A Gpu on a canvas of its own, and the test card on it. */
async function gpuWithCard() {
  if (shared) return shared;
  const canvas = new OffscreenCanvas(1, 1);
  const gl = canvas.getContext("webgl2", { alpha: false, antialias: false, depth: false, stencil: false }) as WebGL2RenderingContext;
  const gpu = new Gpu(gl, 64 * 2 ** 20);
  const bitmap = await createImageBitmap(await (await fetch("/card.png")).blob(), { premultiplyAlpha: "none" });
  const card = gpu.uploadImage(bitmap);
  bitmap.close();
  gpu.mipmaps(card);
  return (shared = { gpu, card });
}

/** A small picture of one grey, for drawings whose ink can be worked out: mipmapped like the card. */
const flats = new Map<number, Surface>();
function flat(gpu: Gpu, grey: number): Surface {
  let surface = flats.get(grey);
  if (!surface) {
    surface = gpu.upload(4, 4, "rgba8", Uint8Array.from({ length: 64 }, (_, i) => (i % 4 === 3 ? 255 : grey)));
    gpu.mipmaps(surface);
    flats.set(grey, surface);
  }
  return surface;
}

/** An effect at a size, on the card or, with `grey`, on a flat picture of that grey. */
type EffectCase = { id: string; values?: Record<string, number | string>; tone?: Partial<Tone>; width: number; height: number; draft?: boolean; post?: boolean; grey?: number };

// The real engine, in its worker, for the engine's tests: started once and kept for the page.
let running: Engine | null = null;
const contextEvents: boolean[] = [];
async function started(): Promise<Engine> {
  if (!running) {
    running = createEngine(() => new Worker("/worker.js", { type: "module" }));
    running.onContext((lost) => contextEvents.push(lost));
  }
  await running.ready;
  return running;
}

/** What a render came to, as plain data: its bitmap closed, its pixels in base64. */
function summary(r: RenderResult) {
  if (r.status !== "done") return r;
  r.bitmap.close();
  return { status: r.status, width: r.width, height: r.height, skipped: r.skipped, effects: r.timings.effects.map((e) => e.id), pixels: r.pixels ? toBase64(r.pixels) : undefined };
}

const H = {
  /** An effect alone (and its tone pass, with `post`): the pixels, base64, rows top first. */
  async effect(c: EffectCase): Promise<string> {
    const { gpu, card } = await gpuWithCard();
    const entry = effectById(c.id)!, effect = EFFECTS[c.id];
    const values = settleValues(entry, c.values ?? {}), colours = layerColours(entry, values), t = { ...entry.tone, ...c.tone };
    const full = { width: c.width, height: c.height }, size = c.draft ? { width: Math.round(c.width / 2), height: Math.round(c.height / 2) } : full;
    const picture = c.grey === undefined ? card : flat(gpu, c.grey);
    const rect = frameRect({ w: picture.width, h: picture.height }, full.width, full.height, CENTRED);
    const source = { surface: picture, rect, key: `${c.grey ?? "card"}|${rect.x},${rect.y},${rect.w},${rect.h}` };
    let out = await effect.render(gpu, { source, size, full, values, colours, tone: { contrast: t.contrast, light: t.light, invert: t.invert && entry.invert }, seed: 7 });
    if (c.post) out = post(gpu, out, t, colours.paper, 7, !effect.ownGrain);
    const bytes = gpu.read(out) as Uint8Array;
    gpu.release(out);
    return toBase64(bytes);
  },

  /** The card at a size, framed as the engine frames it (a stack's ground). */
  async ground(width: number, height: number): Promise<string> {
    const { gpu, card } = await gpuWithCard();
    const rect = frameRect({ w: card.width, h: card.height }, width, height, CENTRED);
    const out = sample(gpu, { surface: card, rect, key: "" }, width, height);
    const bytes = gpu.read(out) as Uint8Array;
    gpu.release(out);
    return toBase64(bytes);
  },

  /** A layer put over another with a blend, opacity and mask: both given as pixels (base64), the ground too. */
  async compose(width: number, height: number, below: string, top: string, ground: string, placement: Placement): Promise<string> {
    const { gpu } = await gpuWithCard();
    const up = (b64: string) => gpu.upload(width, height, "rgba8", Uint8Array.from(atob(b64), (ch) => ch.charCodeAt(0)));
    const b = up(below), t = up(top), g = up(ground);
    const out = compose(gpu, b, t, g, placement);
    const bytes = gpu.read(out) as Uint8Array;
    gpu.release(b, t, g, out);
    return toBase64(bytes);
  },

  /** The tone pass on a plain colour or the card's ground. */
  async tone(width: number, height: number, pixels: string, tone: { glow: number; chroma: number; vignette: number; grain: number }, paper: [number, number, number]): Promise<string> {
    const { gpu } = await gpuWithCard();
    const s = gpu.upload(width, height, "rgba8", Uint8Array.from(atob(pixels), (ch) => ch.charCodeAt(0)));
    const out = post(gpu, s, tone, paper, 7, true);
    const bytes = gpu.read(out) as Uint8Array;
    gpu.release(out);
    return toBase64(bytes);
  },

  /** The shared line screen, drawn in ink on paper. */
  async lines(look: { style: "straight" | "wave" | "hatch"; detail: number; angle: number }, width: number, height: number): Promise<string> {
    const { gpu, card } = await gpuWithCard();
    const full = { width, height }, rect = frameRect({ w: card.width, h: card.height }, width, height, CENTRED);
    const entry = effectById("lines")!, colours = layerColours(entry, settleValues(entry, {}));
    const ribbons = lines(gpu, { source: { surface: card, rect, key: "card-lines" }, full, tone: { contrast: 1.1, light: 0, invert: false }, colours }, look);
    const out = drawRibbons(gpu, colours.paper, ribbons, colours.ink, full, full);
    const bytes = gpu.read(out) as Uint8Array;
    gpu.release(out);
    return toBase64(bytes);
  },

  /** Starts the real engine (once) and says what it can do here. */
  engine: async () => (await (await started()).ready).limits,
  /** Gives the engine a picture: one served here, or one made of bytes (base64) and as many zero bytes after them. */
  async picture(key: string, source: { url: string } | { head: string; zeros?: number; type?: string }) {
    const engine = await started();
    if ("url" in source) return engine.setPicture(key, source);
    const head = Uint8Array.from(atob(source.head), (ch) => ch.charCodeAt(0));
    return engine.setPicture(key, { blob: new Blob([head, new Uint8Array(source.zeros ?? 0)], { type: source.type ?? "" }) });
  },
  /** Asks for renders one after another without waiting between them (then cancels, if asked): how each ended. */
  async render(specs: JobSpec[], options: { cancel?: boolean } = {}) {
    const engine = await started();
    const progress: number[][] = specs.map(() => []);
    const all = specs.map((spec, i) => engine.render(jobOf(spec), (v) => progress[i].push(v)));
    if (options.cancel) engine.cancel();
    return (await Promise.all(all)).map((r, i) => ({ ...summary(r), progress: progress[i] }));
  },
  /** Loses the engine's GPU context and gets it back after `after` ms. */
  loseContext: async (after: number) => (await started()).loseContext(after),
  /** The engine's context events so far: true lost, false back. */
  contextEvents: () => [...contextEvents],
  newLayer,
  DEFAULT_MASK,
  CENTRED,
  toBase64,
  facts: async () => (await gpuWithCard()).gpu.facts,
};

declare global {
  interface Window {
    H: typeof H;
  }
}
window.H = H;
