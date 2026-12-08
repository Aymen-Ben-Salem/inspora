/*
 * THROWAWAY: Image Effects ticket 03, the engine test. Ticket 04 deletes this folder.
 *
 * The test's background thread. The page starts one "engine" worker; for a split run it also starts helpers from
 * this same script and joins each to the engine with a MessageChannel, so bands of rows pass from worker to worker
 * without the page. The engine also runs the GPU path on an OffscreenCanvas, the blur
 * bench and the memory probe, and answers the facts about canvas work in a worker.
 */
import { DEFAULTS, blendOver, box3, fromPlanes, gaussian, planes, prepare, pyramid, runStage, STAGES, stageRows, stageWindow, type EffectId, type Pixels, type Prepared } from "./cpu";
import { GpuEngine } from "./gpu";
import type { FromBand, FromWorker, RunTiming, ToBand, ToWorker, WorkerFacts } from "./protocol";
import { testCard } from "./test-card";

// typed by hand: the webworker lib would change the DOM types of every other file in the program
type WorkerScope = { postMessage(message: unknown, transfer?: Transferable[]): void; onmessage: ((e: MessageEvent) => void) | null; location: { href: string } };
const scope = self as unknown as WorkerScope;
const send = (m: FromWorker, transfer: Transferable[] = []) => scope.postMessage(m, transfer);

let src: Pixels | null = null;
let levels: Pixels[] = [];
let gpu: GpuEngine | null = null;
let helpers: MessagePort[] = [];
let bandId = 0;
const waiting = new Map<number, (m: FromBand) => void>();

// ------------------------------------------------------------ helpers (bands)

const NEEDS: Record<EffectId, Partial<Record<"kuwahara" | "draw", string[]>>> = {
  halftone: { draw: ["radius", "ink", "paper"] }, dither: { draw: ["idx", "tones"] }, glass: { draw: ["base", "table", "lut"] },
  focus: { draw: ["l0", "l1", "l2", "l3", "l4", "l5"] }, paint: { kuwahara: ["fields"], draw: ["C"] },
};


/** Runs a stage across the helpers, each on a band of rows, and puts their rows back together. */
async function splitStage(p: Prepared, stage: "kuwahara" | "draw", out: Uint8ClampedArray, n: number): Promise<number> {
  const total = stageRows(p, stage), per = Math.ceil(total / n), jobs: Promise<FromBand>[] = [];
  for (let k = 0; k < n; k++) {
    const y0 = k * per, y1 = Math.min(total, y0 + per);
    if (y0 >= y1) break;
    const windows = stageWindow(p, stage, y0, y1), a: ToBand["a"] = {}, sent: ToBand["windows"] = [], transfer: Transferable[] = [];
    for (const key of NEEDS[p.effect][stage] ?? []) {
      const win = windows.find((w) => w.key === key), arr = p.a[key];
      if (win) {
        const part = arr.slice(win.from * win.stride, win.to * win.stride);
        a[key] = part; transfer.push(part.buffer);
        sent.push({ key, from: win.from * win.stride, length: arr.length });
      } else a[key] = arr; // small: copied
    }
    const id = ++bandId, msg: ToBand = { t: "band", id, stage, effect: p.effect, width: p.width, height: p.height, seed: p.seed, n: p.n, a, windows: sent, y0, y1 };
    jobs.push(new Promise((resolve) => { waiting.set(id, resolve); helpers[k].postMessage(msg, transfer); }));
  }
  const done = await Promise.all(jobs);
  let slowest = 0;
  for (let k = 0; k < done.length; k++) {
    const y0 = k * per;
    if (stage === "draw") out.set(done[k].rows as Uint8ClampedArray, y0 * p.width * 4);
    else (p.a.C as Float32Array).set(done[k].rows as Float32Array, y0 * p.n.cols * 4);
    slowest = Math.max(slowest, done[k].ms);
  }
  return slowest;
}

// a helper keeps one full-size array per name (replaced when the size changes) and fills in the rows it is sent
const kept = new Map<string, Float32Array | Uint8ClampedArray | Uint8Array>();
function full<T extends Float32Array | Uint8ClampedArray | Uint8Array>(name: string, like: T, length: number): T {
  let a = kept.get(name) as T | undefined;
  if (!a || a.length !== length || a.constructor !== like.constructor) { a = new (like.constructor as { new (n: number): T })(length); kept.set(name, a); }
  return a;
}
function band(m: ToBand, reply: MessagePort) {
  const t0 = performance.now(), a = { ...m.a };
  for (const w of m.windows) { const arr = full(w.key, m.a[w.key], w.length); arr.set(m.a[w.key], w.from); a[w.key] = arr; }
  const p: Prepared = { effect: m.effect, width: m.width, height: m.height, seed: m.seed, n: m.n, a };
  let rows: Float32Array | Uint8ClampedArray;
  if (m.stage === "kuwahara") {
    const C = full("C", new Float32Array(0), m.n.cols * m.n.rows * 4);
    p.a.C = C;
    runStage(p, "kuwahara", new Uint8ClampedArray(0), m.y0, m.y1);
    rows = C.slice(m.y0 * m.n.cols * 4, m.y1 * m.n.cols * 4);
  } else {
    const out = full("out", new Uint8ClampedArray(0), m.width * m.height * 4);
    runStage(p, "draw", out, m.y0, m.y1);
    rows = out.slice(m.y0 * m.width * 4, m.y1 * m.width * 4);
  }
  const msg: FromBand = { t: "band-done", id: m.id, rows, ms: performance.now() - t0 };
  reply.postMessage(msg, [rows.buffer]);
}

// ------------------------------------------------------------ the engine

let outCanvas: OffscreenCanvas | null = null;
function toBitmap(data: Uint8ClampedArray, w: number, h: number): ImageBitmap {
  if (!outCanvas) outCanvas = new OffscreenCanvas(w, h);
  if (outCanvas.width !== w || outCanvas.height !== h) { outCanvas.width = w; outCanvas.height = h; }
  const ctx = outCanvas.getContext("2d")!;
  ctx.putImageData(new ImageData(new Uint8ClampedArray(data.buffer as ArrayBuffer, data.byteOffset, data.length), w, h), 0, 0);
  return outCanvas.transferToImageBitmap();
}

async function run(m: Extract<ToWorker, { t: "run" }>) {
  if (!src) throw new Error("no source");
  const t0 = performance.now(), W = src.width, H = src.height, timing: RunTiming = { totalMs: 0, pyramidMs: 0, prepareMs: 0, stagesMs: 0, bandsComputeMs: 0, blendMs: 0, outputMs: 0 };
  if (m.mode === "split" && !helpers.length) throw new Error("no helpers");
  let under = src, lv = levels;
  for (let i = 0; i < m.layers.length; i++) {
    if (i > 0) { const a = performance.now(); lv = pyramid(under); timing.pyramidMs += performance.now() - a; }
    const out = new Uint8ClampedArray(W * H * 4);
    let a = performance.now();
    const p = prepare(m.layers[i], lv, m.settings[i]);
    timing.prepareMs += performance.now() - a;
    a = performance.now();
    for (const stage of STAGES[m.layers[i]]) {
      if (m.mode === "split") timing.bandsComputeMs! += await splitStage(p, stage, out, helpers.length);
      else runStage(p, stage, out, 0, stageRows(p, stage));
    }
    timing.stagesMs += performance.now() - a;
    if (m.opacity < 1) { a = performance.now(); blendOver(under.data, out, m.opacity); timing.blendMs += performance.now() - a; }
    under = { width: W, height: H, data: out };
  }
  const a = performance.now();
  let bitmap: ImageBitmap | undefined, buffer: ArrayBuffer | undefined;
  if (m.output === "bitmap") bitmap = toBitmap(under.data, W, H);
  else if (m.output === "buffer") buffer = under.data.buffer as ArrayBuffer;
  timing.outputMs = performance.now() - a;
  timing.totalMs = performance.now() - t0;
  send({ t: "done", id: m.id, timing, bitmap, buffer }, bitmap ? [bitmap] : buffer ? [buffer] : []);
}

async function facts(fontUrl: string | null, pageFamily: string | null): Promise<WorkerFacts> {
  const f: WorkerFacts = { offscreen: typeof OffscreenCanvas !== "undefined", offscreen2d: false, offscreenWebgl2: false, fillText: false, fontFace: typeof FontFace !== "undefined", workerFonts: "fonts" in scope, pageFontVisible: "not tried", fontLoaded: "not tried", canvasFilter: false, createImageBitmap: typeof createImageBitmap === "function", nestedWorkers: typeof Worker !== "undefined", hardwareConcurrency: navigator.hardwareConcurrency ?? 0 };
  if (!f.offscreen) return f;
  try {
    const c = new OffscreenCanvas(64, 32), x = c.getContext("2d");
    f.offscreen2d = !!x;
    if (x) {
      x.fillStyle = "#fff"; x.fillRect(0, 0, 64, 32); x.fillStyle = "#000"; x.font = "24px sans-serif"; x.fillText("Hg", 4, 24);
      const d = x.getImageData(0, 0, 64, 32).data; let ink = 0;
      for (let i = 0; i < d.length; i += 4) if (d[i] < 128) ink++;
      f.fillText = ink > 20;
      // the canvas filter: a blurred square leaks past its edge
      const b = new OffscreenCanvas(32, 32), bx = b.getContext("2d")!;
      bx.filter = "blur(4px)"; bx.fillStyle = "#000"; bx.fillRect(12, 12, 8, 8);
      f.canvasFilter = bx.getImageData(8, 16, 1, 1).data[3] > 0;
    }
  } catch { /* stays false */ }
  try { f.offscreenWebgl2 = !!new OffscreenCanvas(4, 4).getContext("webgl2"); } catch { /* false */ }
  // text widths on a fresh canvas each time (a canvas keeps the font it resolved for the same font string)
  const width = (font: string) => { const x = new OffscreenCanvas(8, 8).getContext("2d")!; x.font = font; return x.measureText("Inspora Wwii 0123").width; };
  if (pageFamily && f.offscreen2d) { // the page's own web font, by its family name: does the worker see it?
    const fallback = width("40px monospace"), page = width(`40px ${pageFamily}, monospace`);
    f.pageFontVisible = Math.abs(page - fallback) > 0.5 ? `yes (${pageFamily})` : `no: ${pageFamily} measures as the fallback`;
  }
  if (fontUrl && f.fontFace && f.workerFonts && f.offscreen2d) {
    try { // a web font loaded in the worker and added to its fonts: text drawn with it measures unlike the fallback
      const face = new FontFace("EngineTestFont", `url(${fontUrl})`);
      await face.load();
      (scope as unknown as { fonts: FontFaceSet }).fonts.add(face);
      const fallback = width("40px monospace"), loaded = width("40px EngineTestFont, monospace");
      f.fontLoaded = Math.abs(loaded - fallback) > 0.5 ? `yes: ${loaded.toFixed(1)} px wide against ${fallback.toFixed(1)} px for the fallback` : "loaded, but text still measures as the fallback";
    } catch (error) { f.fontLoaded = `failed: ${String(error).slice(0, 80)}`; }
  }
  return f;
}

/** Paint's working set at w × h, allocated and written to, without the work: the memory a Paint layer needs. */
function paintWorkingSet(w: number, h: number) {
  const rows = Math.max(160, Math.min(h, Math.round(h / 1.65))), cols = Math.max(4, Math.round((w * rows) / h)), n = cols * rows;
  const arrays = [new Uint8ClampedArray(n * 4), ...Array.from({ length: 10 }, () => new Float32Array(n)), new Float32Array(n * 5), new Float32Array(n * 4), new Uint8ClampedArray(w * h * 4), new Uint8ClampedArray(w * h * 4)];
  for (const a of arrays) a.fill(7);
  let sum = 0;
  for (const a of arrays) sum += a[a.length - 1];
  return sum;
}

async function message(m: ToWorker) {
  switch (m.t) {
    case "hello": send({ t: "ready", hardwareConcurrency: navigator.hardwareConcurrency ?? 0 }); return;
    case "helpers": // the engine: a channel to each helper, answered on it
      for (const port of helpers) port.close();
      helpers = m.ports;
      for (const port of helpers) port.onmessage = (e: MessageEvent<FromBand>) => { waiting.get(e.data.id)?.(e.data); waiting.delete(e.data.id); };
      send({ t: "helpers-ready", n: helpers.length });
      return;
    case "port": // a helper: bands of rows from the engine, on this channel
      m.port.onmessage = (e: MessageEvent<ToBand>) => band(e.data, m.port);
      return;
    case "facts": send({ t: "facts", facts: await facts(m.fontUrl, m.pageFamily) }); return;
    case "source": {
      const t0 = performance.now();
      let data: Uint8ClampedArray;
      if (m.photo) {
        const c = new OffscreenCanvas(m.w, m.h), x = c.getContext("2d")!;
        x.imageSmoothingQuality = "high";
        x.drawImage(m.photo, 0, 0, m.w, m.h);
        data = x.getImageData(0, 0, m.w, m.h).data;
        m.photo.close();
      } else data = testCard(m.w, m.h);
      const t1 = performance.now();
      src = { width: m.w, height: m.h, data };
      levels = pyramid(src);
      const t2 = performance.now(), buffer = m.wantBuffer ? (data.slice().buffer as ArrayBuffer) : undefined;
      if (gpu) gpu.setSource(data, m.w, m.h);
      send({ t: "source", id: m.id, makeMs: t1 - t0, pyramidMs: t2 - t1, buffer }, buffer ? [buffer] : []);
      return;
    }
    case "run": try { await run(m); } catch (error) { send({ t: "done", id: m.id, timing: { totalMs: 0, pyramidMs: 0, prepareMs: 0, stagesMs: 0, blendMs: 0, outputMs: 0 }, error: String(error) }); } return;
    case "gpu-init": {
      try {
        gpu?.dispose();
        gpu = new GpuEngine(new OffscreenCanvas(16, 16));
        const compile = gpu.compileEach(m.nonce), facts = gpu.facts();
        const g2 = new GpuEngine(new OffscreenCanvas(16, 16)), parallel = await g2.compileParallel(`${m.nonce}-p`);
        g2.dispose();
        const uploadMs = src ? gpu.setSource(src.data, src.width, src.height) : 0;
        send({ t: "gpu-ready", facts, compile, parallel, uploadMs });
      } catch (error) { send({ t: "gpu-ready", facts: null, compile: [], parallel: null, uploadMs: 0, error: String(error) }); }
      return;
    }
    case "gpu-run": {
      try {
        if (!gpu) throw new Error("no GPU in the worker");
        let t0 = performance.now();
        const issueMs = gpu.run(m.layers, m.settings, m.opacity);
        gpu.sync();
        const firstMs = performance.now() - t0;
        t0 = performance.now();
        for (let i = 0; i < m.reps; i++) gpu.run(m.layers, m.settings, m.opacity);
        gpu.sync();
        const batchedMs = (performance.now() - t0) / Math.max(1, m.reps);
        let presentMs = 0, readbackMs = 0, bitmap: ImageBitmap | undefined;
        if (m.output === "bitmap") {
          const a = performance.now();
          gpu.present();
          bitmap = (gpu.canvas as OffscreenCanvas).transferToImageBitmap();
          presentMs = performance.now() - a;
        }
        if (m.readback) readbackMs = gpu.readback().ms;
        send({ t: "gpu-done", id: m.id, firstMs, batchedMs, issueMs, presentMs, readbackMs, bitmap }, bitmap ? [bitmap] : []);
      } catch (error) { send({ t: "gpu-done", id: m.id, firstMs: 0, batchedMs: 0, issueMs: 0, presentMs: 0, readbackMs: 0, error: String(error) }); }
      return;
    }
    case "blur": {
      try {
        if (!src) throw new Error("no source");
        const t0 = performance.now();
        let sample: Uint8ClampedArray;
        if (m.method === "canvas") {
          const c = new OffscreenCanvas(src.width, src.height), x = c.getContext("2d", { willReadFrequently: false })!;
          const from = new OffscreenCanvas(src.width, src.height);
          from.getContext("2d")!.putImageData(new ImageData(src.data.slice(), src.width, src.height), 0, 0);
          const t1 = performance.now();
          x.filter = `blur(${m.sigma}px)`;
          x.drawImage(from, 0, 0);
          sample = x.getImageData(0, 0, src.width, src.height).data; // waits for the blur
          send({ t: "blur-done", id: m.id, ms: performance.now() - t1, sample: sample.buffer as ArrayBuffer }, [sample.buffer as ArrayBuffer]);
          return;
        }
        const r = Math.max(1, Math.round((Math.sqrt(4 * m.sigma * m.sigma + 1) - 1) / 2)); // three boxes of this radius have about this σ
        const out = planes(src).map((g) => (m.method === "box3" ? box3(g, src!.width, src!.height, r) : gaussian(g, src!.width, src!.height, m.sigma)));
        const ms = performance.now() - t0;
        sample = fromPlanes(out, new Uint8ClampedArray(src.width * src.height * 4));
        send({ t: "blur-done", id: m.id, ms, sample: sample.buffer as ArrayBuffer }, [sample.buffer as ArrayBuffer]);
      } catch (error) { send({ t: "blur-done", id: m.id, ms: 0, error: String(error) }); }
      return;
    }
    case "memory": {
      const t0 = performance.now();
      try {
        if (m.kind === "paint") paintWorkingSet(m.w, m.h);
        else if (m.kind === "canvas") {
          const c = new OffscreenCanvas(m.w, m.h), x = c.getContext("2d");
          if (!x) throw new Error("no 2d context");
          x.fillStyle = "#c86432"; x.fillRect(0, 0, m.w, m.h);
          const d = x.getImageData(m.w - 1, m.h - 1, 1, 1).data;
          if (d[0] !== 200 || d[3] !== 255) throw new Error(`read back ${Array.from(d).join(",")}`);
        } else { // the picture, its pyramid and one light layer (Halftone) at this size
          const data = new Uint8ClampedArray(m.w * m.h * 4);
          for (let i = 0; i < data.length; i += 4) { data[i] = (i >> 6) & 255; data[i + 1] = 128; data[i + 2] = 64; data[i + 3] = 255; }
          const lv = pyramid({ width: m.w, height: m.h, data }), out = new Uint8ClampedArray(m.w * m.h * 4), p = prepare("halftone", lv, DEFAULTS.halftone);
          runStage(p, "draw", out, 0, m.h);
          if (out[out.length - 1] !== 255) throw new Error("nothing drawn");
        }
        send({ t: "memory-done", id: m.id, ok: true, ms: performance.now() - t0, error: "" });
      } catch (error) { send({ t: "memory-done", id: m.id, ok: false, ms: performance.now() - t0, error: String(error).slice(0, 120) }); }
      return;
    }
    case "echo": { // passing pictures: the time to receive what the page sent, and to send one back
      try {
        const t0 = performance.now(), got = m.payload as ImageBitmap | ArrayBuffer;
        if (got instanceof ImageBitmap) { // what a worker does with a picture it is sent: its pixels
          const c = new OffscreenCanvas(got.width, got.height), x = c.getContext("2d")!;
          x.drawImage(got, 0, 0);
          x.getImageData(0, 0, got.width, got.height);
          got.close();
        }
        const inMs = performance.now() - t0, t1 = performance.now();
        let bitmap: ImageBitmap | undefined, buffer: ArrayBuffer | undefined;
        if (m.back === "bitmap") bitmap = toBitmap(src && src.width === m.w && src.height === m.h ? src.data : new Uint8ClampedArray(m.w * m.h * 4), m.w, m.h);
        else if (m.back === "buffer") buffer = (src && src.width === m.w && src.height === m.h ? src.data.slice() : new Uint8ClampedArray(m.w * m.h * 4)).buffer as ArrayBuffer;
        send({ t: "echo", id: m.id, inMs, bitmap, buffer, outMs: performance.now() - t1 }, bitmap ? [bitmap] : buffer ? [buffer] : []);
      } catch (error) { send({ t: "echo", id: m.id, inMs: NaN, outMs: NaN, error: String(error).slice(0, 120) }); }
      return;
    }
  }
}

scope.onmessage = (e: MessageEvent<ToWorker>) => void message(e.data);
