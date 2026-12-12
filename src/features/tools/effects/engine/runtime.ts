import { effectById } from "../table";
import type { TextBlock } from "../design";
import { readTexts } from "../text/words";
import type { Effect, Size } from "./effect";
import { type Placement, compose, placementKey, SHADERS as COMPOSE_SHADERS } from "./gpu/compose";
import { failureMessage, RenderError } from "./errors";
import { Gpu, type Surface } from "./gpu/gpu";
import { present, sample, SHADERS as PASS_SHADERS, type Source } from "./gpu/passes";
import { post, SHADERS as TONE_SHADERS } from "./gpu/tone";
import { frameRect, WHOLE } from "./framing";
import { type CacheBackend, createLayerCache, hash, type StackLayer } from "./layers";
import { type DeviceHints, deviceClass, fitWithin, type Limits, limitsFor } from "./limits";
import { BROKEN, checkPicture, fileTooLarge, readPictureHeader } from "./picture";
import type { PictureResult, PictureSource, RenderJob, RenderResult, Timings } from "./protocol";
import { loadEffect } from "./registry";
import { type Control, createScheduler, draftSize } from "./schedule";
import { type LayerLook, settleLayer } from "./values";
import { placeText, SHADERS as TEXT_SHADERS, textBoxes, textPlate } from "./text";
import { createTextFonts } from "./text-fonts";

// The engine itself, as it runs in its worker (ADR 0001): one WebGL2 context on an OffscreenCanvas, the picture as a
// texture, the layer cache, and one render at a time through the scheduler. The worker file only passes messages.

const FLATTEN = `
uniform sampler2D u_src;
void main() {
  vec4 c = texelFetch(u_src, ivec2(gl_FragCoord.xy), 0);
  o_col = vec4(c.rgb * c.a + (1.0 - c.a), 1.0); // a see-through picture sits on white
}`;

/** A layer as the engine draws it: everything checked and worked out once a render. */
type EngineLayer = StackLayer & LayerLook & { readonly id: string; readonly effect: Effect; readonly placement: Placement };

/**
 * The picture: its key in the caches (the engine's own, never given twice, so a new picture can't meet an old one's
 * results), its file (kept to upload it again after a lost context), its size in the file, and its texture.
 */
type Picture = { readonly key: string; readonly blob: Blob; readonly file: { width: number; height: number }; surface: Surface | null };

/** How a render the scheduler ran came out: drawn, or failed with words for the person and, if it could, a still. */
type Drawn = Extract<RenderResult, { status: "done" | "failed" }>;

const RESET = "The graphics card was reset. Drawing again in a moment…";

// the engine's own passes, built at start; each effect's (its helpers' included) are built when it first loads
const ENGINE_SHADERS = [FLATTEN, ...PASS_SHADERS, ...TONE_SHADERS, ...COMPOSE_SHADERS, ...TEXT_SHADERS];

/** The text's plates: the picture with its In text, the Inside letters, the Over letters. */
type PlateKind = "in" | "inside" | "over";

export type Runtime = ReturnType<typeof createRuntime>;

/**
 * Starts the engine on a canvas of its own. Throws a RenderError when the device can't run it (no WebGL2 here):
 * the page then shows the picture as it is, with that message. `load` fetches an effect's module: tests give their own.
 * `media` is the media storage's address, where the text fonts are.
 */
export function createRuntime(
  canvas: OffscreenCanvas,
  hints: DeviceHints,
  events: { onContext(lost: boolean): void; onProgress(job: RenderJob, value: number): void; onRedraw?(): void },
  load: (id: string) => Promise<Effect> | null = loadEffect,
  options: { media?: string } = {},
) {
  const gl = canvas.getContext("webgl2", { alpha: false, antialias: false, depth: false, stencil: false, preserveDrawingBuffer: false }) as WebGL2RenderingContext | null;
  if (!gl) throw new RenderError("This browser can’t run Image Effects: WebGL 2 isn’t available here.");
  const device = deviceClass(hints);
  const spare = limitsFor(device).spareBytes;
  let gpu = new Gpu(gl, spare);
  const limits: Limits = limitsFor(device, gpu.facts);
  let lost = false;
  let picture: Picture | null = null;
  let pictureSeq = 0;
  // Renders, picture changes and the return of a lost context take turns: a render keeps the picture it started with
  // to its end, and a change waits for it, however many awaits the render has (effects loading, checkpoints).
  let turn: Promise<unknown> = Promise.resolve();
  const inTurn = <T,>(work: () => Promise<T> | T): Promise<T> => {
    const next = turn.then(work);
    turn = next.catch(() => undefined);
    return next;
  };
  const cache = createLayerCache<Surface, EngineLayer>(limits.cacheBytes);
  let compiled = new WeakSet<Effect>(); // effects whose shaders this Gpu has prepared
  void gpu.prepare(ENGINE_SHADERS);
  const fonts = createTextFonts(options.media ?? "");
  fonts.onLanded(() => events.onRedraw?.());
  // the last plate of each kind, kept while what it shows stays the same (a slider on a layer draws no text again)
  const plates = new Map<PlateKind, { key: string; surface: Surface }>();
  const plate = (kind: PlateKind, key: string, make: () => Surface): Surface => {
    const kept = plates.get(kind);
    if (kept?.key === key) return kept.surface;
    if (kept && !lost) gpu.release(kept.surface);
    const surface = make();
    plates.set(kind, { key, surface });
    return surface;
  };
  const dropPlates = (keep: ReadonlySet<PlateKind> = new Set()) => {
    for (const [kind, kept] of plates) {
      if (keep.has(kind)) continue;
      if (!lost) gpu.release(kept.surface);
      plates.delete(kind);
    }
  };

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

  const releaseAll = () => {
    cache.clear({ release: (s) => (lost ? undefined : gpu.release(s)) });
    dropPlates();
  };

  async function setPicture(source: PictureSource): Promise<PictureResult> {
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
    return inTurn((): PictureResult => {
      if (seq !== pictureSeq) { // a newer picture came in meanwhile
        gpu.release(surface);
        return { ok: false, code: "unloadable", message: "Another picture was chosen." };
      }
      releaseAll();
      if (picture?.surface) gpu.release(picture.surface);
      picture = { key: `picture ${seq}`, blob, file: { width: header.width, height: header.height }, surface };
      return { ok: true, width: surface.width, height: surface.height };
    });
  }

  /** A layer of the design as the engine draws it; null for one it leaves out. */
  async function engineLayer(layer: RenderJob["layers"][number], skipped: string[]): Promise<EngineLayer | null> {
    if (layer.hidden || !(layer.opacity > 0)) return null;
    const entry = effectById(layer.effect);
    const loading = entry ? load(entry.id) : null;
    if (!entry || !loading) {
      skipped.push(layer.effect);
      return null;
    }
    const effect = await loading;
    if (!compiled.has(effect)) {
      await gpu.prepare(effect.shaders);
      compiled.add(effect);
    }
    const settled = settleLayer(entry, layer), placement: Placement = { blend: layer.blend, opacity: layer.opacity, mask: layer.mask };
    return {
      ...settled,
      look: JSON.stringify([entry.id, settled.values, settled.tone, settled.post, settled.seed]), // the colours follow from the values
      ownColours: entry.ownColours,
      blend: layer.blend,
      sits: placementKey(placement),
      id: entry.id,
      effect,
      placement,
    };
  }

  /** What a render draws from, and at what sizes: the framed part of the picture, the full size and the size drawn now. */
  function frameFor(job: RenderJob): { source: Source; full: Size; size: Size } | null {
    const pic = picture;
    if (!pic?.surface) return null;
    const full: Size = fitWithin(Math.max(1, Math.round(job.width)), Math.max(1, Math.round(job.height)), limits.maxSide);
    const rect = frameRect({ w: pic.surface.width, h: pic.surface.height }, full.width, full.height, job.framing);
    const source: Source = { surface: pic.surface, rect, key: `${pic.key}|${rect.x},${rect.y},${rect.w},${rect.h}` };
    return { source, full, size: job.quality === "draft" ? draftSize(full) : full };
  }

  /** Puts a surface on the engine's canvas and hands it over as a bitmap for the page. */
  function show(surface: Surface, size: Size, timed = false): ImageBitmap {
    if (canvas.width !== size.width || canvas.height !== size.height) {
      canvas.width = size.width;
      canvas.height = size.height;
    }
    try {
      present(gpu, surface);
      if (timed) gpu.sync();
      if (gl!.isContextLost()) throw new RenderError(RESET);
      return canvas.transferToImageBitmap();
    } finally {
      // The browser gives the canvas a new buffer of the frame's size and keeps the page's old ones to reuse, which
      // saves the next frame of that size 4 ms. Past the spare budget the canvas lets them go, however the frame ended
      // (a context that comes back makes a buffer of the canvas's size): after an 8192 px frame, the next drag's first
      // draft took 60–110 ms longer on Windows while the GPU made and freed buffers that size.
      if (size.width * size.height * 4 > limits.spareBytes) canvas.width = canvas.height = 1;
    }
  }

  async function run(job: RenderJob, control: Control): Promise<Drawn> {
    const started = performance.now();
    if (lost) throw new RenderError(RESET);
    const frame = frameFor(job);
    if (!frame) throw new RenderError("There’s no picture to draw on yet.");
    const { source, full, size } = frame;
    const skipped: string[] = [], layers: EngineLayer[] = [];
    for (const layer of job.layers) {
      const engine = await engineLayer(layer, skipped);
      if (engine) layers.push(engine);
    }
    // the text: its fonts loaded (or given up on for now), then In text drawn into what the layers work on
    const texts: readonly TextBlock[] = readTexts(job.texts ?? []);
    const missingFonts = texts.length ? await fonts.ready(texts) : [];
    await control.checkpoint();
    const said = (blocks: readonly TextBlock[]) => hash(JSON.stringify([blocks, size.width, size.height, missingFonts]));
    const ins = texts.filter((t) => t.placement === "in" && t.text.trim());
    const inside = texts.filter((t) => t.placement === "inside"); // an emptied Inside block still keeps the layers to its (no) letters
    const over = texts.filter((t) => t.placement === "over" && t.text.trim());
    const used = new Set<PlateKind>([...(ins.length ? ["in" as const] : []), ...(inside.length ? ["inside" as const] : []), ...(over.length ? ["over" as const] : [])]);
    dropPlates(used);
    let from = source;
    if (ins.length) {
      const key = `${source.key}|in ${said(ins)}`;
      const surface = plate("in", key, () => {
        const ground = sample(gpu, source, size.width, size.height);
        let letters: Surface | null = null;
        try {
          letters = textPlate(gpu, ins, size);
          return placeText(gpu, ground, { over: letters });
        } finally {
          gpu.release(ground, letters);
        }
      });
      from = { surface, rect: WHOLE, key };
    }
    const effects: Timings["effects"][number][] = [];
    const backend: CacheBackend<Surface, EngineLayer> = {
      ground: () => sample(gpu, from, size.width, size.height),
      async effect(layer, input, progress) {
        const t0 = performance.now();
        const on: Source = input ? { surface: input.surface, rect: WHOLE, key: input.key } : from;
        const drawn = await layer.effect.render(gpu, { source: on, size, full, values: layer.values, colours: layer.colours, tone: layer.tone, grain: layer.post.grain, seed: layer.seed, checkpoint: progress });
        const out = post(gpu, drawn, layer.post, layer.colours.paper, layer.seed, !layer.effect.ownGrain);
        if (job.timed) gpu.sync(out);
        effects.push({ id: layer.id, ms: performance.now() - t0 });
        return out;
      },
      composite: (below, top, layer, ground) => compose(gpu, below, top, ground, layer.placement),
      release: (s) => gpu.release(s),
      bytes: (s) => s.bytes,
    };
    const stack = await cache.render(`${from.key}|${size.width}x${size.height}|${full.width}x${full.height}`, layers, backend, (p) => control.checkpoint(p));
    // Inside, then Over: a new surface, given back once shown (the stack stays the cache's)
    let final = stack;
    if (inside.length || over.length) {
      const ground = inside.length ? sample(gpu, from, size.width, size.height) : null;
      try {
        final = placeText(gpu, stack, {
          ground,
          inside: inside.length ? plate("inside", `inside ${said(inside)}`, () => textPlate(gpu, inside, size, "#000000")) : null,
          over: over.length ? plate("over", `over ${said(over)}`, () => textPlate(gpu, over, size)) : null,
        });
      } finally {
        gpu.release(ground);
      }
    }
    try {
      const pixels = job.pixels ? (gpu.read(final) as Uint8Array) : undefined;
      const bitmap = show(final, size, job.timed);
      const boxes = texts.length ? textBoxes(texts, size) : [];
      return { status: "done", bitmap, width: size.width, height: size.height, timings: { total: performance.now() - started, effects }, skipped, pixels, texts: boxes, missingFonts };
    } finally {
      if (final !== stack) gpu.release(final);
    }
  }

  /** The picture as it is, framed and sized as the render would have been; undefined when even that can't be drawn. */
  function stillOf(job: RenderJob): ImageBitmap | undefined {
    try {
      const frame = frameFor(job);
      if (!frame) return undefined;
      const ground = sample(gpu, frame.source, frame.size.width, frame.size.height);
      try {
        return show(ground, frame.size);
      } finally {
        gpu.release(ground);
      }
    } catch (error) {
      console.error("Image Effects couldn’t draw the picture either:", error);
      return undefined;
    }
  }

  /**
   * A render as the scheduler runs it, in its turn. One that fails says why in words for the person, with the picture
   * as it is to show in its place: never a blank stage.
   */
  async function draw(job: RenderJob, control: Control): Promise<Drawn> {
    try {
      return await run(job, control);
    } catch (error) {
      if (control.stopped) throw error; // dropped: the scheduler says so
      if (lost || gl!.isContextLost()) return { status: "failed", message: RESET }; // whatever the GPU said on its way down
      const message = failureMessage(error), still = stillOf(job);
      return still ? { status: "failed", message, still } : { status: "failed", message };
    }
  }

  const scheduler = createScheduler<RenderJob, Drawn>((job, control) => inTurn(() => draw(job, control)), {
    onProgress: events.onProgress,
    discard: (drawn) => (drawn.status === "done" ? drawn.bitmap : drawn.still)?.close(),
  });

  canvas.addEventListener("webglcontextlost", (event) => {
    event.preventDefault(); // we want it back
    lost = true;
    releaseAll();
    gpu.dispose();
    if (picture) picture.surface = null;
    events.onContext(true);
  });
  canvas.addEventListener("webglcontextrestored", () => {
    gpu = new Gpu(gl, spare);
    compiled = new WeakSet();
    void inTurn(async () => {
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
  });

  return {
    facts: () => gpu.facts,
    limits,
    setPicture,
    async render(job: RenderJob): Promise<RenderResult> {
      const outcome = await scheduler.request(job);
      if (outcome.status === "done") return outcome.result;
      if (outcome.status === "failed") return { status: "failed", message: failureMessage(outcome.error) }; // draw() keeps its own: not expected
      return { status: outcome.status };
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
