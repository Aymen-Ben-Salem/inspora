import { CENTRED, DEFAULT_MASK, newLayer } from "../../design";
import { edgeCharsOnCpu, edgeCharsOnGpu } from "../../effects/ascii";
import { effectById, type Tone } from "../../table";
import { createEngine, deviceHints, type Engine } from "../client";
import { paletteOf } from "../colour";
import { RenderError } from "../errors";
import { frameRect } from "../framing";
import { compose, type Placement } from "../gpu/compose";
import { Gpu, type MarkKind, type Surface } from "../gpu/gpu";
import { sample } from "../gpu/passes";
import type { ExportRequest, RenderResult } from "../protocol";
import type { ImageExport } from "../export";
import type { FrameRect } from "../framing";
import { post } from "../gpu/tone";
import { drawRibbons, lines } from "../helpers/lines";
import { readGrid } from "../helpers/read";
import { loadEffect } from "../registry";
import { createRuntime } from "../runtime";
import { draftSize } from "../schedule";
import { type JobSpec, jobOf, type LayerSpec } from "./jobs";
import { settleLayer } from "../values";

// The browser side of the GPU tests (testing/browser.ts serves it to headless Chromium): the engine's modules, run
// on a WebGL2 canvas in the page or through the real worker. Tests drive it with page.evaluate.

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

/** A pass that reads a surface (coverageRounds' stand-in for an effect using its coverage). */
const COPY = `
uniform sampler2D u_from;
void main() { o_col = texelFetch(u_from, ivec2(gl_FragCoord.xy), 0); }`;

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

/** An effect at a size, on the card or, with `grey`, on a flat picture of that grey; `palette` as a layer's chosen palette ("#rrggbb,…"). */
type EffectCase = { id: string; values?: Record<string, number | string>; tone?: Partial<Tone>; width: number; height: number; draft?: boolean; post?: boolean; grey?: number; palette?: string };

// The real engine, in its worker, for the engine's tests: started once and kept for the page.
let running: Engine | null = null;
const contextEvents: boolean[] = [];
async function started(): Promise<Engine> {
  if (!running) {
    running = createEngine(() => new Worker("/worker.js", { type: "module" }), undefined, { media: `${location.origin}/media` });
    running.onContext((lost) => contextEvents.push(lost));
  }
  await running.ready;
  return running;
}

/** A bitmap's pixels, base64, rows top first. */
function pixelsOfBitmap(bitmap: ImageBitmap): string {
  const canvas = new OffscreenCanvas(bitmap.width, bitmap.height), context = canvas.getContext("2d")!;
  context.drawImage(bitmap, 0, 0);
  return toBase64(new Uint8Array(context.getImageData(0, 0, bitmap.width, bitmap.height).data.buffer));
}

/** What a render came to, as plain data: its bitmap (or a failed one's still) closed, its pixels in base64. */
function summary(r: RenderResult) {
  if (r.status === "failed") {
    r.still?.close();
    return { status: r.status, message: r.message, still: Boolean(r.still) };
  }
  if (r.status !== "done") return r;
  r.bitmap.close();
  return { status: r.status, width: r.width, height: r.height, skipped: r.skipped, effects: r.timings.effects.map((e) => e.id), pixels: r.pixels ? toBase64(r.pixels) : undefined, texts: r.texts, missingFonts: r.missingFonts };
}

const H = {
  /** An effect alone (and its tone pass, with `post`): the pixels, base64, rows top first. */
  async effect(c: EffectCase): Promise<string> {
    const { gpu, card } = await gpuWithCard();
    const entry = effectById(c.id)!, effect = (await loadEffect(c.id))!;
    let look = settleLayer(entry, { values: c.values ?? {}, tone: { ...entry.tone, ...c.tone } });
    if (c.palette) look = { ...look, colours: { ...look.colours, palette: paletteOf(c.palette) } }; // designs don't carry a palette's colours yet (ticket 13)
    const full = { width: c.width, height: c.height }, size = c.draft ? draftSize(full) : full;
    const picture = c.grey === undefined ? card : flat(gpu, c.grey);
    const rect = frameRect({ w: picture.width, h: picture.height }, full.width, full.height, CENTRED);
    const source = { surface: picture, rect, key: `${c.grey ?? "card"}|${rect.x},${rect.y},${rect.w},${rect.h}` };
    let out = await effect.render(gpu, { source, size, full, values: look.values, colours: look.colours, tone: look.tone, grain: look.post.grain, seed: look.seed });
    if (c.post) out = post(gpu, out, look.post, look.colours.paper, look.seed, !effect.ownGrain);
    const bytes = gpu.read(out) as Uint8Array;
    gpu.release(out);
    return toBase64(bytes);
  },

  /**
   * The progress an effect reports through input.checkpoint while it draws (its slow layout's steps), drawn once on the
   * card at fixed settings; empty for an effect that reports none. With `then`, the progress of a second render on the
   * same picture with those values changed: empty when it kept the first one's layout.
   */
  async checkpoints(c: EffectCase & { then?: Record<string, number | string> }): Promise<number[]> {
    const { gpu, card } = await gpuWithCard();
    const entry = effectById(c.id)!, effect = (await loadEffect(c.id))!, full = { width: c.width, height: c.height }, rect = frameRect({ w: card.width, h: card.height }, full.width, full.height, CENTRED);
    const source = { surface: card, rect, key: `checkpoints ${c.id} ${JSON.stringify(c)}|${rect.x},${rect.y},${rect.w},${rect.h}` }; // its own key: no layout kept from another case
    let seen: number[] = [];
    for (const values of c.then ? [c.values ?? {}, { ...c.values, ...c.then }] : [c.values ?? {}]) {
      const look = settleLayer(entry, { values, tone: { ...entry.tone, ...c.tone } });
      seen = [];
      const out = await effect.render(gpu, { source, size: full, full, values: look.values, colours: look.colours, tone: look.tone, grain: look.post.grain, seed: look.seed, checkpoint: async (p) => void seen.push(p) });
      gpu.release(out);
    }
    return seen;
  },

  /**
   * The surfaces an effect leaves behind: drawn once to fill its caches (grids it keeps for the next render), then
   * again, counting what the second render didn't give back. Its output is given back as the engine would.
   */
  async leftBehind(c: EffectCase): Promise<number> {
    const { gpu } = await gpuWithCard();
    await H.effect(c);
    const before = gpu.lent;
    await H.effect(c);
    return gpu.lent - before;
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

  /** Marks laid over a surface of one colour (gpu.marks, 9 numbers a mark; a kind, or a kind a mark): its pixels, RGBA bytes in base64. */
  async marks(width: number, height: number, ground: readonly number[], kind: MarkKind | readonly number[], marks: readonly number[], blend: "over" | "add", atlas?: { width: number; height: number; pixels: readonly number[]; cell: [number, number]; per: number }): Promise<string> {
    const { gpu } = await gpuWithCard();
    const s = gpu.upload(width, height, "rgba8", Uint8Array.from({ length: width * height * 4 }, (_, i) => ground[i % 4]));
    const a = atlas ? gpu.upload(atlas.width, atlas.height, "rgba8", Uint8Array.from(atlas.pixels)) : null;
    gpu.marks(s, typeof kind === "string" ? kind : Uint8Array.from(kind), new Float32Array(marks), blend, a && atlas ? { surface: a, cell: atlas.cell, per: atlas.per } : undefined);
    const bytes = gpu.read(s) as Uint8Array;
    gpu.release(s, a);
    return toBase64(bytes);
  },

  /** Convex polygons painted each in its colour (gpu.paint): the surface's pixels, RGBA bytes in base64. */
  async paint(width: number, height: number, polygons: readonly (readonly number[] | null)[], rgb: readonly number[], most?: number): Promise<string> {
    const { gpu } = await gpuWithCard();
    const s = gpu.paint(width, height, polygons, rgb, most);
    const bytes = gpu.read(s) as Uint8Array;
    gpu.release(s);
    return toBase64(bytes);
  },

  /**
   * gpu.coverage for each shape (a polygon in pixels, y down) in turn, twice: the pixels each covers, first on new
   * surfaces, then on the same surfaces again (read by a pass and given back between the rounds, as an effect does).
   */
  async coverageRounds(width: number, height: number, shapes: readonly (readonly number[])[]): Promise<number[][]> {
    const { gpu } = await gpuWithCard();
    const covered = (s: Surface) => {
      const bytes = gpu.read(s) as Uint8Array, per = bytes.length / (width * height);
      let n = 0;
      for (let i = 0; i < bytes.length; i += per) if (bytes[i] > 127) n++;
      return n;
    };
    const rounds: number[][] = [];
    for (let round = 0; round < 2; round++) {
      const covs = shapes.map((shape) => gpu.coverage(width, height, [shape], 1));
      rounds.push(covs.map(covered));
      const used = gpu.target(width, height);
      for (const c of covs) gpu.draw(COPY, used, { u_from: c });
      gpu.release(used, ...covs);
    }
    return rounds;
  },

  /**
   * The multisampled buffers gpu.coverage makes for each of `sizes` filled in turn, on a Gpu of its own with a spare
   * budget of `budget` bytes; after each fill, `plain` targets of its size are lent and given back, as an effect's
   * passes give theirs back between fills. 0 for a fill that took a kept buffer.
   */
  async fillsMade(sizes: readonly (readonly [number, number])[], budget: number, plain: number): Promise<number[]> {
    const canvas = new OffscreenCanvas(1, 1), gl = canvas.getContext("webgl2", { alpha: false, antialias: false, depth: false, stencil: false }) as WebGL2RenderingContext;
    const gpu = new Gpu(gl, budget), make = gl.createRenderbuffer.bind(gl), made: number[] = [];
    let count = 0;
    gl.createRenderbuffer = () => (count++, make());
    for (const [w, h] of sizes) {
      const before = count;
      gpu.release(gpu.coverage(w, h, [[1, 1, w - 1, 1, w - 1, h - 1, 1, h - 1]], 1));
      made.push(count - before);
      gpu.release(...Array.from({ length: plain }, () => gpu.target(w, h)));
    }
    gpu.dispose();
    return made;
  },

  /**
   * gpu.uploadKept, step by step on 3 × 2 surfaces: which surface each step got (a, b… in the order they first came)
   * and the first byte it holds, and the surfaces left lent. The data is changed behind uploadKept's back between steps
   * (which its callers never do), so a step that sent it again shows the change.
   */
  async keptUploads() {
    const { gpu } = await gpuWithCard();
    const before = gpu.lent, data = Uint8Array.from({ length: 24 }, (_, i) => i * 10), other = Uint8Array.from(data, (v) => 255 - v);
    const names = new Map<Surface, string>(), steps: string[] = [];
    const name = (s: Surface) => names.get(s) ?? (names.set(s, String.fromCharCode(97 + names.size)), names.get(s)!);
    const take = (s: Surface) => {
      steps.push(`${name(s)} ${gpu.read(s)[0]}`);
      gpu.release(s);
    };
    take(gpu.uploadKept(3, 2, "rgba8", data));
    data[0] = 7;
    take(gpu.uploadKept(3, 2, "rgba8", data)); // spare and still holding it: lent as it is
    const plain = gpu.target(3, 2); // the only spare one, so taken though it holds data
    name(plain);
    const kept = gpu.uploadKept(3, 2, "rgba8", data); // sent again, to a new surface
    name(kept);
    gpu.release(plain, kept);
    const t = gpu.target(3, 2); // the plain one, though the kept one went back last
    steps.push(name(t));
    gpu.release(t);
    take(gpu.uploadKept(3, 2, "rgba8", data));
    const drawn = gpu.uploadKept(3, 2, "rgba8", data);
    gpu.draw("void main() { o_col = vec4(1.0); }", drawn); // drawn into: it holds the data no more
    gpu.release(drawn);
    data[0] = 9;
    take(gpu.uploadKept(3, 2, "rgba8", data));
    take(gpu.uploadKept(3, 2, "rgba8", other)); // other data: sent, into the spare one holding none
    return { steps, left: gpu.lent - before };
  },

  /** gpu.kept: how many times `make` ran over three asks, two with one tag, and whether the second got the first's surface. */
  async keptSurfaces() {
    const { gpu } = await gpuWithCard();
    const before = gpu.lent, anchor = {};
    let made = 0;
    const make = () => {
      made++;
      const s = gpu.target(5, 3);
      gpu.draw("void main() { o_col = vec4(0.5); }", s);
      return s;
    };
    const a = gpu.kept(anchor, "x", make);
    gpu.release(a);
    const b = gpu.kept(anchor, "x", make);
    gpu.release(b);
    const c = gpu.kept(anchor, "y", make);
    gpu.release(c);
    return { made, same: a === b, left: gpu.lent - before };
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
    const entry = effectById("lines")!, { colours } = settleLayer(entry, { values: {}, tone: entry.tone });
    const ribbons = lines(gpu, { source: { surface: card, rect, key: "card-lines" }, full, tone: { contrast: 1.1, light: 0, invert: false }, colours }, look);
    const out = drawRibbons(gpu, colours.paper, ribbons, colours.ink, full, full);
    const bytes = gpu.read(out) as Uint8Array;
    gpu.release(out);
    return toBase64(bytes);
  },

  /** ASCII's edge characters for a cols × rows layout of the card, found on the GPU and on the CPU. */
  async asciiEdges(cols: number, rows: number, edges: number, tone: { contrast: number; light: number }) {
    const { gpu, card } = await gpuWithCard();
    const fine = readGrid(gpu, { surface: card, rect: { x: 0, y: 0, w: 1, h: 1 }, key: "card-ascii" }, cols * 4, rows * 4);
    return { gpu: edgeCharsOnGpu(gpu, fine, cols, rows, tone, edges), cpu: edgeCharsOnCpu(fine, cols, rows, tone, edges) };
  },

  /** Starts the real engine (once) and says what it can do here. */
  engine: async () => (await (await started()).ready).limits,
  /** Gives the engine a picture: one served here, or one made of bytes (base64) and as many zero bytes after them. */
  async picture(source: { url: string } | { head: string; zeros?: number; type?: string }) {
    const engine = await started();
    if ("url" in source) return engine.setPicture(source);
    const head = Uint8Array.from(atob(source.head), (ch) => ch.charCodeAt(0));
    return engine.setPicture({ blob: new Blob([head, new Uint8Array(source.zeros ?? 0)], { type: source.type ?? "" }) });
  },
  /** A picture call with no file in it, as from a page whose file went missing (Safari's toBlob can give null). */
  pictureWithoutFile: async () => (await started()).setPicture({ blob: null as unknown as Blob }),
  /** Asks for renders one after another without waiting between them (then cancels, if asked): how each ended. */
  async render(specs: JobSpec[], options: { cancel?: boolean } = {}) {
    const engine = await started();
    const progress: number[][] = specs.map(() => []);
    const all = specs.map((spec, i) => engine.render(jobOf(spec), (v) => progress[i].push(v)));
    if (options.cancel) engine.cancel();
    return (await Promise.all(all)).map((r, i) => ({ ...summary(r), progress: progress[i] }));
  },
  /**
   * Asks for a render and, while it draws, gives the engine another picture, as a file already in hand so it arrives
   * mid-render: how the render ended and what the picture call said.
   */
  async renderWhilePicture(spec: JobSpec, url: string) {
    const engine = await started(), blob = await (await fetch(url)).blob();
    const drawing = engine.render(jobOf(spec));
    const changed = await engine.setPicture({ blob });
    return { ended: summary(await drawing), changed };
  },
  /**
   * A render on an engine of its own, here on the page, whose effects throw when they draw: `words`, a RenderError
   * meant for the person; `bug`, anything else. How it ended, its still's pixels (base64) and what reached the console.
   */
  async failing(spec: JobSpec, error: "words" | "bug") {
    const logged: string[] = [], log = console.error;
    console.error = (...args: unknown[]) => void logged.push(args.map(String).join(" "));
    try {
      const fail = () => {
        throw error === "words" ? new RenderError("This device can’t draw that.") : new Error("a bug of ours");
      };
      const runtime = createRuntime(new OffscreenCanvas(1, 1), deviceHints(), { onContext() {}, onProgress() {} }, (id) => loadEffect(id)?.then((effect) => ({ ...effect, render: fail })) ?? null);
      await runtime.setPicture({ url: "/card.png" });
      const r = await runtime.render(jobOf(spec));
      if (r.status !== "failed") return { status: r.status, logged };
      const still = r.still ? { width: r.still.width, height: r.still.height, pixels: pixelsOfBitmap(r.still) } : undefined;
      r.still?.close();
      return { status: r.status, message: r.message, still, logged };
    } finally {
      console.error = log;
    }
  },
  /**
   * The size an engine of its own, here on the page with a phone's budgets, leaves its canvas at after a frame `side`
   * pixels square; with `lose`, the GPU context is lost as the frame is shown. How the render ended, and that size.
   */
  async canvasAfter(side: number, lose: boolean) {
    const canvas = new OffscreenCanvas(1, 1), phone = { userAgent: "iPhone", maxTouchPoints: 5, mobile: true };
    const runtime = createRuntime(canvas, phone, { onContext() {}, onProgress() {} });
    const gl = canvas.getContext("webgl2") as WebGL2RenderingContext, ext = gl.getExtension("WEBGL_lose_context");
    let gone = false;
    if (lose) gl.isContextLost = () => (gone ||= canvas.width > 1); // the first look at it once the frame is on it
    await runtime.setPicture({ url: "/card.png" });
    const r = await runtime.render(jobOf({ layers: [], width: side, height: side }));
    if (r.status === "done") r.bitmap.close();
    const ended = { status: r.status, width: canvas.width, height: canvas.height };
    ext?.loseContext(); // lets the engine's memory go
    return ended;
  },
  /**
   * A render on an engine of its own, here on the page, whose effect is still loading while the GPU context is lost
   * and comes back: how that render ended, the context events, and the same design's pixels (base64) drawn before and
   * after.
   */
  async lostMidRender(spec: JobSpec) {
    const canvas = new OffscreenCanvas(1, 1), context: boolean[] = [];
    let gate: Promise<void> | null = null, open = () => {};
    const runtime = createRuntime(canvas, deviceHints(), { onContext: (lost) => void context.push(lost), onProgress() {} }, (id) => {
      const loading = loadEffect(id), held = gate;
      return loading && held ? held.then(() => loading) : loading;
    });
    const gl = canvas.getContext("webgl2") as WebGL2RenderingContext, ext = gl.getExtension("WEBGL_lose_context")!;
    const event = (name: string) => new Promise<void>((resolve) => canvas.addEventListener(name, () => resolve(), { once: true }));
    const pixels = async () => {
      const r = await runtime.render(jobOf({ ...spec, pixels: true }));
      if (r.status !== "done") return r.status;
      r.bitmap.close();
      return toBase64(r.pixels!);
    };
    await runtime.setPicture({ url: "/card.png" });
    const before = await pixels();
    gate = new Promise((resolve) => (open = resolve));
    const drawing = runtime.render(jobOf(spec)); // waits on its effect
    const gone = event("webglcontextlost");
    ext.loseContext();
    await gone;
    const back = event("webglcontextrestored");
    await new Promise((r) => setTimeout(r, 50)); // as a hidden page's comes back: not in the task that lost it
    ext.restoreContext();
    await back;
    gate = null;
    open(); // the effect comes in with the context back, the render still in its turn
    const ended = summary(await drawing);
    while (context.length < 2) await new Promise((r) => setTimeout(r, 10));
    const after = await pixels();
    ext.loseContext(); // lets the engine's memory go
    return { ended, context, before, after };
  },
  /**
   * An image export through the real worker (then cancelled, if asked): how it ended and, for each file, its size,
   * its bytes and its pixels as a browser decodes them (base64, rows top first).
   */
  async exportImage(spec: JobSpec, image: ImageExport, options: { cancel?: boolean } = {}) {
    const engine = await started(), progress: number[] = [];
    const exporting = engine.exportFiles({ kind: "image", quality: "full", render: jobOf(spec), image }, (v) => progress.push(v));
    if (options.cancel) engine.cancel();
    const r = await exporting;
    if (r.status !== "done" || r.made.kind !== "image") return { status: r.status, message: r.status === "failed" ? r.message : undefined, files: [], progress };
    const files: { width: number; height: number; decoded: [number, number]; bytes: string; pixels: string }[] = [];
    for (const file of r.made.files) {
      const bitmap = await createImageBitmap(new Blob([file.bytes as Uint8Array<ArrayBuffer>]), { colorSpaceConversion: "none", premultiplyAlpha: "none" });
      files.push({ width: file.width, height: file.height, decoded: [bitmap.width, bitmap.height], bytes: toBase64(file.bytes), pixels: pixelsOfBitmap(bitmap) });
      bitmap.close();
    }
    return { status: r.status, files, progress };
  },
  /**
   * A vector export of one layer through the real worker: the file's text, whether the browser's XML parser refused
   * it, and for an SVG its pixels as the browser draws it at width × height (base64).
   */
  async exportVector(layer: LayerSpec, width: number, height: number, format: "svg" | "txt", about: { title?: string; description?: string } = {}) {
    const engine = await started(), [settled] = jobOf({ layers: [layer], width, height }).layers;
    const request: ExportRequest = { kind: "vector", quality: "full", width, height, framing: CENTRED, layer: settled, format, about };
    const r = await engine.exportFiles(request);
    if (r.status !== "done" || r.made.kind !== "vector") return { status: r.status, message: r.status === "failed" ? r.message : undefined };
    const text = r.made.text;
    if (format === "txt") return { status: r.status, text };
    const parsed = new DOMParser().parseFromString(text, "image/svg+xml"), refused = parsed.getElementsByTagName("parsererror").length > 0;
    const url = URL.createObjectURL(new Blob([text], { type: "image/svg+xml" }));
    try {
      const img = new Image();
      img.src = url;
      await img.decode();
      const canvas = new OffscreenCanvas(width, height), g = canvas.getContext("2d")!;
      g.drawImage(img, 0, 0, width, height);
      return { status: r.status, text, refused, pixels: toBase64(new Uint8Array(g.getImageData(0, 0, width, height).data.buffer)) };
    } finally {
      URL.revokeObjectURL(url);
    }
  },
  /** The zoom clip's design drawn at `scale` times the clip's size and kept, then a frame of it: the part `view`, at the clip's size (pixels, base64). */
  async clipFrame(spec: JobSpec, scale: number, view: FrameRect) {
    const engine = await started();
    const r = await engine.exportFiles({ kind: "clip", quality: "full", render: jobOf({ ...spec, width: spec.width * scale, height: spec.height * scale }) });
    if (r.status !== "done") return { status: r.status };
    const frame = await engine.clipFrame(view, spec.width, spec.height);
    engine.closeClip();
    if (!frame.bitmap) return { status: "failed", message: frame.message };
    const pixels = pixelsOfBitmap(frame.bitmap);
    frame.bitmap.close();
    return { status: "done", width: spec.width, height: spec.height, pixels };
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
