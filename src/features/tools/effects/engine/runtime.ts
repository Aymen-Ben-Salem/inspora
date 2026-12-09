import { effectById } from "../table";
import { type Colours, layerColours } from "./colour";
import type { Effect, EffectInput, Size } from "./effect";
import { type Placement, compose, placementKey, SHADERS as COMPOSE_SHADERS } from "./gpu/compose";
import { Gpu, GpuError, type Surface } from "./gpu/gpu";
import { present, sample, SHADERS as PASS_SHADERS, type Source } from "./gpu/passes";
import { post, type PostTone, SHADERS as TONE_SHADERS } from "./gpu/tone";
import { frameRect, WHOLE } from "./framing";
import { type CacheBackend, createLayerCache, type StackLayer } from "./layers";
import { type DeviceHints, deviceClass, fitWithin, type Limits, limitsFor } from "./limits";
import { BROKEN, checkPicture, fileTooLarge, readPictureHeader } from "./picture";
import type { PictureResult, PictureSource, RenderJob, RenderResult, Timings } from "./protocol";
import { loadEffect } from "./registry";
import { type Control, createScheduler } from "./schedule";
import { settleValues } from "./values";

// The engine itself, as it runs in its worker (ADR 0001): one WebGL2 context on an OffscreenCanvas, the picture as a
// texture, the layer cache, and one render at a time through the scheduler. The worker file only passes messages.

const FLATTEN = `
uniform sampler2D u_src;
void main() {
  vec4 c = texelFetch(u_src, ivec2(gl_FragCoord.xy), 0);
  o_col = vec4(c.rgb * c.a + (1.0 - c.a), 1.0); // a see-through picture sits on white
}`;

/** A layer as the engine draws it: everything checked and worked out once a render. */
type EngineLayer = StackLayer & {
  readonly id: string;
  readonly effect: Effect;
  readonly values: Record<string, number | string>;
  readonly colours: Colours;
  readonly tone: EffectInput["tone"];
  readonly post: PostTone;
  readonly seed: number;
  readonly placement: Placement;
};

/** The picture: its file (kept to upload it again after a lost context), its size in the file, and its texture. */
type Picture = { readonly key: string; readonly blob: Blob; readonly file: { width: number; height: number }; surface: Surface | null };

export type Frame = Exclude<RenderResult, { status: "superseded" | "cancelled" | "failed" }>;

/** A render that couldn't finish, with words for the person. */
export class RenderError extends Error {}

const RESET = "The graphics card was reset. Drawing again in a moment…";

// the engine's own passes, built at start; each effect's (its helpers' included) are built when it first loads
const ENGINE_SHADERS = [FLATTEN, ...PASS_SHADERS, ...TONE_SHADERS, ...COMPOSE_SHADERS];

export type Runtime = ReturnType<typeof createRuntime>;

/**
 * Starts the engine on a canvas of its own. Throws a RenderError when the device can't run it (no WebGL2 here):
 * the page then shows the picture as it is, with that message.
 */
export function createRuntime(canvas: OffscreenCanvas, hints: DeviceHints, events: { onContext(lost: boolean): void; onProgress(job: RenderJob, value: number): void }) {
  const gl = canvas.getContext("webgl2", { alpha: false, antialias: false, depth: false, stencil: false, preserveDrawingBuffer: false }) as WebGL2RenderingContext | null;
  if (!gl) throw new RenderError("This browser can’t run Image Effects: WebGL 2 isn’t available here.");
  const device = deviceClass(hints);
  const spare = limitsFor(device).spareBytes;
  let gpu = new Gpu(gl, spare);
  const limits: Limits = limitsFor(device, gpu.facts);
  let lost = false;
  let picture: Picture | null = null;
  let pictureSeq = 0;
  const cache = createLayerCache<Surface, EngineLayer>(limits.cacheBytes);
  let compiled = new WeakSet<Effect>(); // effects whose shaders this Gpu has prepared
  void gpu.prepare(ENGINE_SHADERS);

  /** The decoded picture, scaled to fit the device on its way in, oriented as its file says. */
  async function decode(blob: Blob, width: number, height: number): Promise<ImageBitmap> {
    const fit = fitWithin(width, height, limits.maxSide);
    const options: ImageBitmapOptions = { premultiplyAlpha: "none", imageOrientation: "from-image", colorSpaceConversion: "default" };
    // one side only: if the browser turns the picture before scaling it, it still keeps its shape
    let bitmap = await createImageBitmap(blob, fit.width < width ? { ...options, resizeWidth: fit.width, resizeQuality: "high" } : options);
    if (Math.max(bitmap.width, bitmap.height) > limits.maxSide) {
      const again = fitWithin(bitmap.width, bitmap.height, limits.maxSide);
      const smaller = await createImageBitmap(bitmap, { resizeWidth: again.width, resizeHeight: again.height, resizeQuality: "high" });
      bitmap.close();
      bitmap = smaller;
    }
    return bitmap;
  }

  /** The picture on the GPU: flattened on white, with its mip levels for sampling it down. */
  async function upload(blob: Blob, width: number, height: number): Promise<Surface> {
    const bitmap = await decode(blob, width, height);
    try {
      const raw = gpu.uploadImage(bitmap), flat = gpu.target(bitmap.width, bitmap.height);
      gpu.draw(FLATTEN, flat, { u_src: raw });
      gpu.release(raw);
      gpu.mipmaps(flat);
      return flat;
    } finally {
      bitmap.close();
    }
  }

  const releaseAll = () => cache.clear({ release: (s) => (lost ? undefined : gpu.release(s)) });

  async function setPicture(key: string, source: PictureSource): Promise<PictureResult> {
    const seq = ++pictureSeq;
    let blob: Blob;
    try {
      blob = "blob" in source ? source.blob : await fetch(source.url).then((r) => (r.ok ? r.blob() : Promise.reject(new Error(String(r.status)))));
    } catch {
      return { ok: false, code: "unloadable", message: "This picture couldn’t be loaded. Check the connection and try again." };
    }
    const large = fileTooLarge(blob.size, limits);
    if (large) return { ok: false, ...large };
    const bytes = new Uint8Array(await blob.arrayBuffer());
    const problem = checkPicture(bytes, limits);
    if (problem) return { ok: false, ...problem };
    const header = readPictureHeader(bytes)!;
    let surface: Surface;
    try {
      surface = await upload(blob, header.width, header.height);
    } catch {
      return { ok: false, ...BROKEN };
    }
    if (seq !== pictureSeq) { // a newer picture came in meanwhile
      gpu.release(surface);
      return { ok: false, code: "unloadable", message: "Another picture was chosen." };
    }
    releaseAll();
    if (picture?.surface) gpu.release(picture.surface);
    picture = { key, blob, file: { width: header.width, height: header.height }, surface };
    return { ok: true, width: surface.width, height: surface.height };
  }

  /** A layer of the design as the engine draws it; null for one it leaves out. */
  async function engineLayer(layer: RenderJob["layers"][number], skipped: string[]): Promise<EngineLayer | null> {
    if (layer.hidden || !(layer.opacity > 0)) return null;
    const entry = effectById(layer.effect);
    const loading = entry ? loadEffect(entry.id) : null;
    if (!entry || !loading) {
      skipped.push(layer.effect);
      return null;
    }
    const effect = await loading;
    if (!compiled.has(effect)) {
      await gpu.prepare(effect.shaders);
      compiled.add(effect);
    }
    const values = settleValues(entry, layer.values), colours = layerColours(entry, values), t = layer.tone;
    const seed = Number.isFinite(Number(values.seed)) ? Number(values.seed) : 7;
    const tone = { contrast: t.contrast, light: t.light, invert: t.invert && entry.invert };
    const placement: Placement = { blend: layer.blend, opacity: layer.opacity, mask: layer.mask };
    return {
      look: JSON.stringify([entry.id, values, tone, t.glow, t.chroma, t.vignette, t.grain, seed]),
      ownColours: entry.ownColours,
      blend: layer.blend,
      sits: placementKey(placement),
      id: entry.id,
      effect,
      values,
      colours,
      tone,
      post: { glow: t.glow, chroma: t.chroma, vignette: t.vignette, grain: t.grain },
      seed,
      placement,
    };
  }

  async function run(job: RenderJob, control: Control): Promise<Frame> {
    const started = performance.now();
    if (lost) throw new RenderError(RESET);
    const pic = picture;
    if (!pic?.surface) throw new RenderError("There’s no picture to draw on yet.");
    const full: Size = fitWithin(Math.max(1, Math.round(job.width)), Math.max(1, Math.round(job.height)), limits.maxSide);
    const size: Size = job.quality === "draft" ? { width: Math.max(1, Math.round(full.width / 2)), height: Math.max(1, Math.round(full.height / 2)) } : full;
    const rect = frameRect({ w: pic.surface.width, h: pic.surface.height }, full.width, full.height, job.framing);
    const source: Source = { surface: pic.surface, rect, key: `${pic.key}|${rect.x},${rect.y},${rect.w},${rect.h}` };
    const skipped: string[] = [], layers: EngineLayer[] = [];
    for (const layer of job.layers) {
      const engine = await engineLayer(layer, skipped);
      if (engine) layers.push(engine);
    }
    await control.checkpoint();
    const effects: Timings["effects"][number][] = [];
    const backend: CacheBackend<Surface, EngineLayer> = {
      ground: () => sample(gpu, source, size.width, size.height),
      async effect(layer, input) {
        const t0 = performance.now();
        const from: Source = input ? { surface: input.surface, rect: WHOLE, key: input.key } : source;
        const drawn = await layer.effect.render(gpu, { source: from, size, full, values: layer.values, colours: layer.colours, tone: layer.tone, seed: layer.seed });
        const out = post(gpu, drawn, layer.post, layer.colours.paper, layer.seed, !layer.effect.ownGrain);
        if (job.timed) gpu.sync();
        effects.push({ id: layer.id, ms: performance.now() - t0 });
        return out;
      },
      composite: (below, top, layer, ground) => compose(gpu, below, top, ground, layer.placement),
      release: (s) => gpu.release(s),
      bytes: (s) => s.bytes,
    };
    const final = await cache.render(`${source.key}|${size.width}x${size.height}|${full.width}x${full.height}`, layers, backend, (p) => control.checkpoint(p));
    const pixels = job.pixels ? (gpu.read(final) as Uint8Array) : undefined;
    if (canvas.width !== size.width || canvas.height !== size.height) {
      canvas.width = size.width;
      canvas.height = size.height;
    }
    present(gpu, final);
    if (job.timed) gpu.sync();
    if (gl!.isContextLost()) throw new RenderError(RESET);
    const bitmap = canvas.transferToImageBitmap();
    return { status: "done", bitmap, width: size.width, height: size.height, timings: { total: performance.now() - started, effects }, skipped, pixels };
  }

  const scheduler = createScheduler<RenderJob, Frame>(run, { onProgress: events.onProgress, discard: (frame) => frame.bitmap.close() });

  canvas.addEventListener("webglcontextlost", (event) => {
    event.preventDefault(); // we want it back
    lost = true;
    releaseAll();
    gpu.dispose();
    if (picture) picture.surface = null;
    events.onContext(true);
  });
  canvas.addEventListener("webglcontextrestored", async () => {
    gpu = new Gpu(gl, spare);
    compiled = new WeakSet();
    await gpu.prepare(ENGINE_SHADERS);
    if (picture) {
      try {
        picture.surface = await upload(picture.blob, picture.file.width, picture.file.height);
      } catch {
        picture = null;
      }
    }
    lost = false;
    events.onContext(false);
  });

  return {
    facts: () => gpu.facts,
    limits,
    setPicture,
    async render(job: RenderJob): Promise<RenderResult> {
      const outcome = await scheduler.request(job);
      if (outcome.status !== "failed") return outcome.status === "done" ? outcome.result : { status: outcome.status };
      const error = outcome.error;
      if (lost || gl.isContextLost()) return { status: "failed", message: RESET }; // whatever the GPU said on its way down
      return { status: "failed", message: error instanceof RenderError || error instanceof GpuError ? error.message : "Something went wrong drawing this design. Try again, or try another effect." };
    },
    cancel: () => scheduler.cancel(),
    /** Tests: lose the context as a hidden page can, and get it back after `after` ms. */
    loseContext(after: number) {
      const ext = gl.getExtension("WEBGL_lose_context");
      ext?.loseContext();
      setTimeout(() => ext?.restoreContext(), after);
    },
  };
}
