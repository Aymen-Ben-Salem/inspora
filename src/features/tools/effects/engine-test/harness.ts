/*
 * THROWAWAY: Image Effects ticket 03, the engine test. Ticket 04 deletes this folder.
 *
 * The page's side of the test: it starts the worker, runs every case, watches the page's own thread while each
 * one runs, and keeps the numbers (in localStorage too, so a phone whose tab crashes or reloads keeps what it
 * measured, and the step that stopped it is recorded).
 */
import { DEFAULTS, DRAG, EFFECT_IDS, STAGES, blendOver, gridSize, prepare, pyramid, runStage, sampleGrid, stageRows, type EffectId, type Pixels, type Settings } from "./cpu";
import { EFFECT_PROGRAMS, GpuEngine, type GpuFacts } from "./gpu";
import type { FromWorker, ToWorker, WorkerFacts } from "./protocol";

export type SizeLabel = "draft" | "full" | "max";
export type Size = { label: SizeLabel; w: number; h: number };
export type EngineName = "page" | "worker" | "workers" | "gpu" | "gpu-worker";
export const ENGINE_NAMES: Record<EngineName, string> = {
  page: "CPU on the page", worker: "CPU, 1 worker", workers: "CPU, split workers", gpu: "GPU on the page", "gpu-worker": "GPU in a worker",
};
/** What a run covers: everything, or one part of it. */
export type Part = "all" | "effects" | "drag" | "blurs" | "memory" | "facts";

export type EffectRow = {
  effect: EffectId; engine: EngineName; size: SizeLabel; w: number; h: number; layers: number; runs: number;
  /** Request to picture on screen, median. */
  totalMs: number;
  /** The engine's own work, median: the worker's compute, or the GPU's time per render measured back to back. */
  computeMs: number;
  /** The page's own thread busy with this case, per run, median. */
  pageMs: number;
  /** The longest gap between two frames while the case ran (a held-up page shows here, in every browser). */
  frameGapMs: number;
  /** The longest task the browser reports (Chrome and Edge only). */
  longTaskMs: number | null;
  note: string;
};
export type DragRow = { effect: EffectId; engine: EngineName; updatesPerSecond: number; frameGapMs: number; longTaskMs: number | null; note: string };
export type BlurRow = { method: string; where: "worker" | "page"; sigma: number; w: number; h: number; ms: number; diff: string; note: string };
export type TransferRow = { what: string; w: number; h: number; pageMs: number; totalMs: number; workerMs: number };
export type CompileRow = { where: "page" | "worker"; what: string; ms: number; note: string };
export type MemoryRow = { kind: string; largestOk: string; firstFail: string; note: string };
export type ParityRow = { effect: EffectId; size: string; diff: string };
export type Results = {
  started: string; part: Part; device: Record<string, string>; facts: Record<string, string>; sizes: Size[];
  compile: CompileRow[]; transfers: TransferRow[]; effects: EffectRow[]; drag: DragRow[]; blurs: BlurRow[]; parity: ParityRow[];
  memory: MemoryRow[]; crashed: string[]; log: string[];
};
export const emptyResults = (part: Part = "all"): Results => ({
  started: new Date().toISOString(), part, device: {}, facts: {}, sizes: [], compile: [], transfers: [], effects: [], drag: [], blurs: [], parity: [], memory: [], crashed: [], log: [],
});

const median = (a: number[]) => { const s = [...a].sort((x, y) => x - y); return s.length ? (s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2) : NaN; };
const now = () => performance.now();
const frame = () => new Promise<number>((r) => requestAnimationFrame(r));
const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));

// ------------------------------------------------------------ the page's own thread

/** Watches the page's thread: frame gaps (every browser) and long tasks (where the browser reports them). */
export class Monitor {
  static readonly longTasks = typeof PerformanceObserver !== "undefined" && (PerformanceObserver.supportedEntryTypes ?? []).includes("longtask");
  private raf = 0;
  private last = 0;
  private gap = 0;
  private longTask = 0;
  private observer: PerformanceObserver | null = null;
  start() {
    this.gap = 0; this.longTask = 0; this.last = 0;
    const tick = (t: number) => { if (this.last) this.gap = Math.max(this.gap, t - this.last); this.last = t; this.raf = requestAnimationFrame(tick); };
    this.raf = requestAnimationFrame(tick);
    if (Monitor.longTasks) {
      this.observer = new PerformanceObserver((list) => { for (const e of list.getEntries()) this.longTask = Math.max(this.longTask, e.duration); });
      this.observer.observe({ type: "longtask" });
    }
  }
  async stop() {
    await frame(); await frame(); // let a frame that was held up land
    cancelAnimationFrame(this.raf);
    if (this.observer) { for (const e of this.observer.takeRecords()) this.longTask = Math.max(this.longTask, e.duration); this.observer.disconnect(); }
    return { frameGapMs: this.gap, longTaskMs: Monitor.longTasks ? this.longTask : null };
  }
}

// ------------------------------------------------------------ the worker

type Waiter = { resolve: (m: FromWorker) => void; reject: (e: Error) => void; timer: ReturnType<typeof setTimeout> };

/** A worker running worker.ts: the engine, or a helper for split runs (the bundler builds it from this one place). */
const spawn = () => new Worker(new URL("./worker.ts", import.meta.url), { type: "module" });

export class WorkerClient {
  readonly worker: Worker;
  private nextId = 1;
  private byId = new Map<number, Waiter>();
  private byType = new Map<string, Waiter[]>();
  constructor() {
    this.worker = spawn();
    this.worker.onmessage = (e: MessageEvent<FromWorker>) => {
      const m = e.data, waiter = "id" in m ? this.byId.get(m.id) : this.byType.get(m.t)?.shift();
      if (!waiter) return;
      if ("id" in m) this.byId.delete(m.id);
      clearTimeout(waiter.timer);
      waiter.resolve(m);
    };
    this.worker.onerror = (e) => this.failAll(new Error(`the worker failed: ${e.message || "no message"}`));
    this.worker.onmessageerror = () => this.failAll(new Error("a message from the worker could not be read"));
  }
  private failAll(error: Error) {
    for (const w of this.byId.values()) { clearTimeout(w.timer); w.reject(error); }
    for (const q of this.byType.values()) for (const w of q) { clearTimeout(w.timer); w.reject(error); }
    this.byId.clear(); this.byType.clear();
  }
  id() { return this.nextId++; }
  /** Sends a message that is answered with its id. */
  ask<T extends FromWorker>(m: ToWorker & { id: number }, transfer: Transferable[] = [], timeoutMs = 180_000): Promise<T> {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => { this.byId.delete(m.id); reject(new Error(`no answer to ${m.t} in ${timeoutMs / 1000} s`)); }, timeoutMs);
      this.byId.set(m.id, { resolve: resolve as (m: FromWorker) => void, reject, timer });
      this.worker.postMessage(m, transfer);
    });
  }
  /** Sends a message answered by type. */
  askType<T extends FromWorker>(m: ToWorker, type: T["t"], timeoutMs = 60_000, transfer: Transferable[] = []): Promise<T> {
    return new Promise((resolve, reject) => {
      const q = this.byType.get(type) ?? [], timer = setTimeout(() => reject(new Error(`no answer to ${m.t} in ${timeoutMs / 1000} s`)), timeoutMs);
      q.push({ resolve: resolve as (m: FromWorker) => void, reject, timer });
      this.byType.set(type, q);
      this.worker.postMessage(m, transfer);
    });
  }
  terminate() { this.failAll(new Error("the worker was stopped")); this.worker.terminate(); }
}

// ------------------------------------------------------------ what is kept between visits

const STORE = "inspora-engine-test-03";
type Probe = { kind: string; largestOk: string; trying: string };
export type Stored = { results: Results; plan: string[]; cursor: number; running: boolean; probe: Probe | null };
export function loadStored(): Stored | null {
  try { return JSON.parse(localStorage.getItem(STORE) ?? "null") as Stored | null; } catch { return null; }
}
const save = (s: Stored) => { try { localStorage.setItem(STORE, JSON.stringify(s)); } catch { /* full or blocked: the copy button still has them */ } };
export const clearStored = () => { try { localStorage.removeItem(STORE); } catch { /* blocked */ } };

function deviceFacts(): Record<string, string> {
  const n = navigator as Navigator & { deviceMemory?: number; userAgentData?: { platform?: string; mobile?: boolean } };
  return {
    userAgent: n.userAgent,
    platform: n.userAgentData?.platform || n.platform || "",
    mobile: String(n.userAgentData?.mobile ?? /Mobi|iPhone|Android/.test(n.userAgent)),
    cores: String(n.hardwareConcurrency ?? "?"),
    memoryGB: n.deviceMemory ? String(n.deviceMemory) : "not reported",
    dpr: String(devicePixelRatio),
    screen: `${screen.width}×${screen.height}`,
    automated: n.webdriver ? "yes (driven by a test script: emulated, not a person's browser)" : "no",
    crossOriginIsolated: String(self.crossOriginIsolated),
  };
}

const fmt = (v: number | null | undefined) => (v == null || Number.isNaN(v) ? "n/a" : v >= 100 ? v.toFixed(0) : v >= 10 ? v.toFixed(1) : v.toFixed(2));
export { fmt as formatMs };

/** The numbers, as text to paste into the ticket. */
export function resultsText(r: Results): string {
  const f = fmt, lines = ["# Engine test (Image Effects ticket 03)", `Started ${r.started} · part: ${r.part}`, ""];
  lines.push("## Device", ...Object.entries(r.device).map(([k, v]) => `- ${k}: ${v}`), "");
  lines.push("## Facts", ...Object.entries(r.facts).map(([k, v]) => `- ${k}: ${v}`), "");
  if (r.sizes.length) lines.push(`Sizes: ${r.sizes.map((s) => `${s.label} ${s.w}×${s.h}`).join(" · ")}`, "");
  if (r.crashed.length) lines.push("## Steps that stopped the page (crash or reload)", ...r.crashed.map((c) => `- ${c}`), "");
  if (r.compile.length) lines.push("## Start-up and shader compile (ms)", "| where | what | ms | note |", "|---|---|---|---|", ...r.compile.map((c) => `| ${c.where} | ${c.what} | ${f(c.ms)} | ${c.note} |`), "");
  if (r.transfers.length) lines.push("## Passing pictures (ms)", "| what | size | page thread | round trip | worker |", "|---|---|---|---|---|", ...r.transfers.map((t) => `| ${t.what} | ${t.w}×${t.h} | ${f(t.pageMs)} | ${f(t.totalMs)} | ${f(t.workerMs)} |`), "");
  if (r.effects.length) lines.push("## Effects (ms, median)", "| effect | engine | size | layers | to screen | engine work | page thread | longest frame | longest task | runs | note |", "|---|---|---|---|---|---|---|---|---|---|---|",
    ...r.effects.map((e) => `| ${e.effect} | ${ENGINE_NAMES[e.engine]} | ${e.size} ${e.w}×${e.h} | ${e.layers} | ${f(e.totalMs)} | ${f(e.computeMs)} | ${f(e.pageMs)} | ${f(e.frameGapMs)} | ${f(e.longTaskMs)} | ${e.runs} | ${e.note} |`), "");
  if (r.drag.length) lines.push("## Dragging a slider, draft size", "| effect | engine | updates/s | longest frame | longest task | note |", "|---|---|---|---|---|---|", ...r.drag.map((d) => `| ${d.effect} | ${ENGINE_NAMES[d.engine]} | ${f(d.updatesPerSecond)} | ${f(d.frameGapMs)} | ${f(d.longTaskMs)} | ${d.note} |`), "");
  if (r.blurs.length) lines.push("## Blurs (ms)", "| method | where | σ | size | ms | vs the full Gaussian | note |", "|---|---|---|---|---|---|---|", ...r.blurs.map((b) => `| ${b.method} | ${b.where} | ${b.sigma} | ${b.w}×${b.h} | ${f(b.ms)} | ${b.diff} | ${b.note} |`), "");
  if (r.parity.length) lines.push("## Same picture from the CPU and the GPU?", "| effect | size | difference |", "|---|---|---|", ...r.parity.map((p) => `| ${p.effect} | ${p.size} | ${p.diff} |`), "");
  if (r.memory.length) lines.push("## Largest picture (4:3)", "| what | largest that worked | first that failed | note |", "|---|---|---|---|", ...r.memory.map((m) => `| ${m.kind} | ${m.largestOk} | ${m.firstFail} | ${m.note} |`), "");
  if (r.log.length) lines.push("## Log", ...r.log.map((l) => `- ${l}`));
  return lines.join("\n");
}

/** Mean difference between two pictures (0–255 a channel) and the share of pixels off by more than 16 in a channel. */
export function compare(a: Uint8ClampedArray, b: Uint8ClampedArray): string {
  if (a.length !== b.length) return `sizes differ (${a.length} vs ${b.length})`;
  let sum = 0, off = 0;
  for (let i = 0; i < a.length; i += 4) {
    const dr = Math.abs(a[i] - b[i]), dg = Math.abs(a[i + 1] - b[i + 1]), db = Math.abs(a[i + 2] - b[i + 2]);
    sum += dr + dg + db;
    if (dr > 16 || dg > 16 || db > 16) off++;
  }
  const n = a.length / 4;
  return `mean ${(sum / (n * 3)).toFixed(2)}, ${((off / n) * 100).toFixed(2)}% of pixels off by > 16`;
}

/** The same, on averages of b × b pixel blocks: whether two pictures have the same tones where their patterns differ. */
export function compareBlocks(a: Uint8ClampedArray, b: Uint8ClampedArray, w: number, h: number, size: number): string {
  if (a.length !== b.length) return "sizes differ";
  let sum = 0, n = 0;
  for (let by = 0; by + size <= h; by += size) for (let bx = 0; bx + size <= w; bx += size) {
    for (let c = 0; c < 3; c++) {
      let sa = 0, sb = 0;
      for (let y = by; y < by + size; y++) for (let x = bx, i = (y * w + bx) * 4 + c; x < bx + size; x++, i += 4) { sa += a[i]; sb += b[i]; }
      sum += Math.abs(sa - sb) / (size * size);
      n++;
    }
  }
  return `mean ${(sum / n).toFixed(2)}`;
}

// ------------------------------------------------------------ the plan

const ENGINES: EngineName[] = ["page", "worker", "workers", "gpu", "gpu-worker"];
const MEMORY: Record<string, string> = {
  "worker-picture": "worker: the picture, its pyramid and a Halftone layer",
  "worker-paint": "worker: Paint's working set",
  "worker-canvas": "worker: OffscreenCanvas 2D, filled and read back",
  "page-canvas": "page: canvas 2D, filled and read back",
  "gpu-halftone": "page GPU: the picture and a Halftone layer",
  "gpu-paint": "page GPU: the picture and a Paint layer",
};
const MEMORY_SIDES = [2048, 3072, 4096, 5120, 6144, 8192];

/** Every step of a part, in order: the same list on every visit, so a reload can carry on after a crash. */
export function makePlan(part: Part): string[] {
  const steps = ["facts"];
  if (part === "all" || part === "effects") {
    steps.push("compile", "transfers");
    for (const effect of EFFECT_IDS) for (const size of ["draft", "full", "max"] as SizeLabel[]) for (const layers of [1, 4]) {
      if (size === "max" && layers === 4) continue;
      for (const engine of ENGINES) {
        if (engine === "page" && (size === "max" || layers === 4)) continue; // his tool's way, once per size: it holds the page
        if (engine === "workers" && size === "max") continue;
        steps.push(`effect:${effect}:${size}:${layers}:${engine}`);
      }
    }
    steps.push("parity");
  }
  if (part === "all" || part === "drag") for (const effect of EFFECT_IDS) for (const engine of ENGINES) steps.push(`drag:${effect}:${engine}`);
  if (part === "all" || part === "blurs") steps.push("blurs");
  if (part === "all" || part === "memory") for (const kind of Object.keys(MEMORY)) steps.push(`memory:${kind}`); // last: it can crash the tab
  return steps;
}

// ------------------------------------------------------------ the bench

export type Progress = { step: string; done: number; total: number };
export type BenchOptions = {
  /** Where results are shown: a bitmaprenderer canvas for worker results, a 2D one for the page's, and the page GPU's. */
  bitmapCanvas: HTMLCanvasElement;
  putCanvas: HTMLCanvasElement;
  gpuCanvas: HTMLCanvasElement;
  photo: () => ImageBitmap | null;
  onProgress: (p: Progress) => void;
  onResults: (r: Results) => void;
  cancelled: () => boolean;
};

export class Bench {
  private worker: WorkerClient | null = null;
  private helpers: Worker[] = [];
  private gpu: GpuEngine | null = null;
  private gpuFailed = false;
  private gpuWorker: "untried" | "ok" | "failed" = "untried";
  private src: Pixels | null = null;
  private levels: Pixels[] = [];
  private srcSize = "";
  private results: Results;
  private plan: string[] = [];
  private cursor = 0;
  private probe: Probe | null = null;
  private wfacts: WorkerFacts | null = null;
  private gfacts: GpuFacts | null = null;
  private bands = 2;

  constructor(private o: BenchOptions, stored: Stored | null) {
    this.results = stored?.results ?? emptyResults();
    if (!stored) return;
    this.plan = stored.plan;
    this.cursor = stored.cursor;
    if (stored.running) { // the page went away during a step: that step stopped it
      const step = this.plan[this.cursor] ?? "?";
      if (!this.results.crashed.includes(step)) this.results.crashed.push(step);
      if (stored.probe) this.results.memory.push({ kind: stored.probe.kind, largestOk: stored.probe.largestOk, firstFail: `${stored.probe.trying} (the tab stopped)`, note: "the page crashed or reloaded while trying this size" });
      this.cursor++;
      this.store(false);
    }
  }
  get current() { return this.results; }
  /** Steps of an earlier run still to do (it was stopped, or the tab crashed). */
  get left() { return Math.max(0, this.plan.length - this.cursor); }
  /** Forgets the results and any run to carry on with (the worker and the GPU stay). */
  reset() { this.plan = []; this.cursor = 0; this.probe = null; this.results = emptyResults(); clearStored(); this.publish(); }
  /** The picture changed (a photo, or the test card again): make it anew at the next step. */
  resetSource() { this.srcSize = ""; }
  /** A line in the results' log, such as the page being hidden during a step. */
  mark(line: string) { this.log(`${this.plan[this.cursor] ?? "between steps"}: ${line}`); }
  private publish() { this.o.onResults({ ...this.results }); }
  private log(line: string) { this.results.log.push(line); this.publish(); }
  private store(running: boolean) { save({ results: this.results, plan: this.plan, cursor: this.cursor, running, probe: this.probe }); }

  /** Runs a part from its start, or (with no part) carries on with the earlier run. */
  async run(part?: Part) {
    if (part) { this.plan = makePlan(part); this.cursor = 0; this.results = emptyResults(part); this.publish(); }
    const total = this.plan.length;
    while (this.cursor < total && !this.o.cancelled()) {
      const step = this.plan[this.cursor];
      this.o.onProgress({ step, done: this.cursor, total });
      this.probe = null;
      this.store(true);
      try { await this.step(step); } catch (error) { this.log(`${step}: ${String(error).slice(0, 240)}`); }
      this.probe = null;
      this.cursor++;
      this.store(false);
      this.publish();
      await pause(30);
    }
    this.o.onProgress({ step: this.cursor >= total ? "done" : "stopped", done: this.cursor, total });
  }

  // ---------------------------------------------------------- setup

  private async startWorker(): Promise<number> {
    this.worker?.terminate();
    for (const h of this.helpers) h.terminate();
    this.helpers = [];
    this.gpuWorker = "untried";
    const t0 = now();
    this.worker = new WorkerClient();
    const ready = await this.worker.askType<Extract<FromWorker, { t: "ready" }>>({ t: "hello" }, "ready");
    const ms = now() - t0, cores = ready.hardwareConcurrency || navigator.hardwareConcurrency || 2;
    this.bands = Math.min(4, Math.max(2, cores));
    return ms;
  }

  private async ensureReady() {
    if (!this.worker) {
      const ms = await this.startWorker();
      if (!this.results.compile.some((c) => c.what.startsWith("worker start"))) this.results.compile.push({ where: "worker", what: "worker start (new Worker to its first answer)", ms, note: "" });
    }
    this.wfacts ??= (await this.worker!.askType<Extract<FromWorker, { t: "facts" }>>({ t: "facts", fontUrl: fontUrl(), pageFamily: pageFamily() }, "facts")).facts;
    if (!this.gpu && !this.gpuFailed) {
      try { this.gpu = new GpuEngine(this.o.gpuCanvas); this.gfacts = this.gpu.facts(); this.gpu.compileEach(`warm-${Math.random()}`); }
      catch (error) { this.gpuFailed = true; this.gpu = null; this.log(`page GPU: ${String(error)}`); }
    }
    if (!this.results.sizes.length) {
      // the largest is 4K's long side (the largest export), or less where the GPU's textures are smaller
      const cap = Math.min(4096, this.gfacts?.maxTexture ?? 4096);
      this.results.sizes = [{ label: "draft", w: 768, h: 576 }, { label: "full", w: 1536, h: 1152 }, { label: "max", w: cap, h: Math.round((cap * 3) / 4) }];
    }
  }

  /** The helpers for split runs: started by the page as the engine is, each joined to the engine by a channel. */
  private async ensureHelpers() {
    if (this.helpers.length) return;
    const t0 = now(), helpers = Array.from({ length: this.bands }, () => spawn());
    try {
      await Promise.all(helpers.map((h) => new Promise<void>((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error("a helper didn't answer in 30 s")), 30_000);
        h.onmessage = (e: MessageEvent<FromWorker>) => { if (e.data.t === "ready") { clearTimeout(timer); resolve(); } };
        h.onerror = (e) => { clearTimeout(timer); reject(new Error(`a helper failed: ${e.message || "no message"}`)); };
        h.postMessage({ t: "hello" } satisfies ToWorker);
      })));
    } catch (error) { for (const h of helpers) h.terminate(); throw error; }
    const started = now() - t0, ports = helpers.map((h) => {
      const channel = new MessageChannel();
      h.postMessage({ t: "port", port: channel.port1 } satisfies ToWorker, [channel.port1]);
      return channel.port2;
    });
    await this.worker!.askType<Extract<FromWorker, { t: "helpers-ready" }>>({ t: "helpers", ports }, "helpers-ready", 30_000, ports);
    this.helpers = helpers;
    if (!this.results.compile.some((c) => c.what.includes("helpers start"))) this.results.compile.push({ where: "worker", what: `${helpers.length} helpers start, together (new Worker to their first answer)`, ms: started, note: "for split runs; each is joined to the engine by a MessageChannel" });
  }

  /** The GPU engine in the worker: started once, timed when `record`. */
  private async ensureWorkerGpu(record: boolean) {
    if (this.gpuWorker !== "untried") return this.gpuWorker === "ok";
    if (!this.wfacts?.offscreenWebgl2) { this.gpuWorker = "failed"; return false; }
    const m = await this.worker!.askType<Extract<FromWorker, { t: "gpu-ready" }>>({ t: "gpu-init", nonce: `w${Math.random()}` }, "gpu-ready", 120_000);
    if (m.error) { this.gpuWorker = "failed"; this.log(`worker GPU: ${m.error}`); return false; }
    this.gpuWorker = "ok";
    if (record) {
      this.results.compile.push({ where: "worker", what: "every program, one by one, waiting", ms: m.compile.reduce((a, e) => a + e.ms, 0), note: "the page is not held up" });
      if (m.parallel) this.results.compile.push({ where: "worker", what: "every program at once (KHR_parallel_shader_compile)", ms: m.parallel.wallMs, note: m.parallel.parallel ? "" : "extension missing" });
    }
    return true;
  }

  /** Makes the picture at w × h in the worker (the test card, or the photo) and gives the page and both GPUs a copy. */
  private async source(w: number, h: number) {
    const key = `${w}x${h}`;
    if (this.srcSize === key) return;
    const id = this.worker!.id(), from = this.o.photo(), photo = from ? await createImageBitmap(from) : undefined;
    const m = await this.worker!.ask<Extract<FromWorker, { t: "source" }>>({ t: "source", id, w, h, photo, wantBuffer: true }, photo ? [photo] : []);
    this.src = { width: w, height: h, data: new Uint8ClampedArray(m.buffer!) };
    this.levels = pyramid(this.src);
    this.gpu?.setSource(this.src.data, w, h);
    this.srcSize = key;
  }

  // ---------------------------------------------------------- engines

  private displayBitmap(bitmap: ImageBitmap) {
    const t0 = now(), c = this.o.bitmapCanvas;
    if (c.width !== bitmap.width || c.height !== bitmap.height) { c.width = bitmap.width; c.height = bitmap.height; }
    const ctx = c.getContext("bitmaprenderer") as ImageBitmapRenderingContext | null;
    if (ctx) ctx.transferFromImageBitmap(bitmap);
    else { c.getContext("2d")?.drawImage(bitmap, 0, 0); bitmap.close(); }
    return now() - t0;
  }
  private displayPixels(data: Uint8ClampedArray, w: number, h: number) {
    const t0 = now(), c = this.o.putCanvas;
    if (c.width !== w || c.height !== h) { c.width = w; c.height = h; }
    c.getContext("2d")!.putImageData(new ImageData(new Uint8ClampedArray(data.buffer as ArrayBuffer, data.byteOffset, data.length), w, h), 0, 0);
    return now() - t0;
  }

  /** One render on an engine, shown on screen. */
  private async once(engine: EngineName, layers: EffectId[], settings: Settings[], opacity: number): Promise<{ totalMs: number; computeMs: number; pageMs: number; data?: Uint8ClampedArray }> {
    const W = this.src!.width, H = this.src!.height;
    if (engine === "page") { // the CPU code on the page's own thread, as his tool does it
      const t0 = now();
      let under = this.src!, lv = this.levels;
      for (let i = 0; i < layers.length; i++) {
        if (i > 0) lv = pyramid(under);
        const out = new Uint8ClampedArray(W * H * 4), p = prepare(layers[i], lv, settings[i]);
        for (const stage of STAGES[layers[i]]) runStage(p, stage, out, 0, stageRows(p, stage));
        if (opacity < 1) blendOver(under.data, out, opacity);
        under = { width: W, height: H, data: out };
      }
      const compute = now() - t0, shown = this.displayPixels(under.data, W, H);
      return { totalMs: now() - t0, computeMs: compute, pageMs: compute + shown, data: under.data };
    }
    if (engine === "worker" || engine === "workers") {
      const id = this.worker!.id(), t0 = now();
      const m = await this.worker!.ask<Extract<FromWorker, { t: "done" }>>({ t: "run", id, mode: engine === "workers" ? "split" : "one", bands: this.bands, layers, settings, opacity, output: this.wfacts?.offscreen2d ? "bitmap" : "buffer" });
      if (m.error) throw new Error(m.error);
      let pageMs = 0, data: Uint8ClampedArray | undefined;
      if (m.bitmap) pageMs = this.displayBitmap(m.bitmap);
      else if (m.buffer) { data = new Uint8ClampedArray(m.buffer); pageMs = this.displayPixels(data, W, H); }
      return { totalMs: now() - t0, computeMs: m.timing.totalMs - m.timing.outputMs, pageMs, data };
    }
    if (engine === "gpu") {
      const t0 = now(), issue = this.gpu!.run(layers, settings, opacity), present = this.gpu!.present();
      this.gpu!.sync(); // waits for the GPU: the picture is ready
      return { totalMs: now() - t0, computeMs: NaN, pageMs: issue + present };
    }
    const id = this.worker!.id(), t0 = now();
    const m = await this.worker!.ask<Extract<FromWorker, { t: "gpu-done" }>>({ t: "gpu-run", id, layers, settings, opacity, reps: 0, output: "bitmap", readback: false });
    if (m.error) throw new Error(m.error);
    const pageMs = m.bitmap ? this.displayBitmap(m.bitmap) : 0;
    return { totalMs: now() - t0, computeMs: m.firstMs, pageMs };
  }

  /** GPU time per render: renders back to back with one wait at the end. */
  private async gpuBatched(engine: "gpu" | "gpu-worker", layers: EffectId[], settings: Settings[], opacity: number, reps: number): Promise<number> {
    if (engine === "gpu") {
      const t0 = now();
      for (let i = 0; i < reps; i++) this.gpu!.run(layers, settings, opacity);
      this.gpu!.sync();
      return (now() - t0) / reps;
    }
    const m = await this.worker!.ask<Extract<FromWorker, { t: "gpu-done" }>>({ t: "gpu-run", id: this.worker!.id(), layers, settings, opacity, reps, output: "none", readback: false });
    if (m.error) throw new Error(m.error);
    return m.batchedMs;
  }

  /** Why an engine can't run here, or null when it can. */
  private async unavailable(engine: EngineName): Promise<string | null> {
    if (engine === "gpu" && !this.gpu) return "no WebGL2 on the page";
    if (engine === "gpu-worker" && !(await this.ensureWorkerGpu(false))) return "no WebGL2 in a worker";
    if (engine === "workers") {
      try { await this.ensureHelpers(); } catch (error) { return `no helpers: ${String(error).slice(0, 120)}`; }
    }
    return null;
  }

  // ---------------------------------------------------------- steps

  private async step(step: string) {
    await this.ensureReady();
    const [kind, ...rest] = step.split(":");
    if (kind === "facts") return this.stepFacts();
    if (kind === "compile") return this.stepCompile();
    if (kind === "transfers") return this.stepTransfers();
    if (kind === "effect") return this.stepEffect(rest[0] as EffectId, rest[1] as SizeLabel, Number(rest[2]), rest[3] as EngineName);
    if (kind === "drag") return this.stepDrag(rest[0] as EffectId, rest[1] as EngineName);
    if (kind === "blurs") return this.stepBlurs();
    if (kind === "parity") return this.stepParity();
    if (kind === "memory") return this.stepMemory(rest[0]);
  }

  private async stepFacts() {
    this.results.device = deviceFacts();
    const w = this.wfacts!, g = this.gfacts, f: Record<string, string> = {};
    f["GPU"] = g ? `${g.renderer} (${g.vendor})` : "no WebGL2 on the page";
    if (g) {
      f["max texture / renderbuffer / viewport"] = `${g.maxTexture} / ${g.maxRenderbuffer} / ${g.maxViewport.join("×")}`;
      f["KHR_parallel_shader_compile"] = String(g.parallelCompile);
      f["float render targets"] = g.floatTargets;
      f["OES_texture_float_linear"] = String(g.floatLinear);
      f["EXT_disjoint_timer_query_webgl2"] = String(g.timerQuery);
    }
    f["worker: OffscreenCanvas / its 2d / its webgl2"] = `${w.offscreen} / ${w.offscreen2d} / ${w.offscreenWebgl2}`;
    f["worker: fillText draws text"] = String(w.fillText);
    f["worker: FontFace / self.fonts"] = `${w.fontFace} / ${w.workerFonts}`;
    f["worker: the page's web font, by name"] = w.pageFontVisible;
    f["worker: a web font loaded in the worker"] = w.fontLoaded;
    f["worker: canvas filter blurs"] = String(w.canvasFilter);
    f["worker: createImageBitmap"] = String(w.createImageBitmap);
    f["worker: workers inside a worker"] = String(w.nestedWorkers);
    f["worker: hardwareConcurrency"] = String(w.hardwareConcurrency);
    f["helpers for split runs"] = String(this.bands);
    const c = document.createElement("canvas"), x = c.getContext("2d")!;
    c.width = c.height = 32;
    x.filter = "blur(4px)"; x.fillStyle = "#000"; x.fillRect(12, 12, 8, 8);
    f["page: canvas filter blurs"] = String("filter" in x && x.getImageData(8, 16, 1, 1).data[3] > 0);
    f["page: bitmaprenderer"] = String(!!document.createElement("canvas").getContext("bitmaprenderer"));
    f["page: long tasks reported"] = String(Monitor.longTasks);
    try {
      const b = await createImageBitmap(new ImageData(8, 8), { resizeWidth: 4, resizeHeight: 4, resizeQuality: "high" });
      f["createImageBitmap resize options"] = b.width === 4 ? "honoured" : `ignored (${b.width}×${b.height})`;
      b.close();
    } catch (error) { f["createImageBitmap resize options"] = `error: ${String(error).slice(0, 80)}`; }
    this.results.facts = f;
  }

  private async stepCompile() {
    if (this.gpu) {
      const fresh = new GpuEngine(document.createElement("canvas")), each = fresh.compileEach(`n${Math.random()}`);
      fresh.dispose();
      for (const effect of EFFECT_IDS) {
        const ms = each.filter((e) => EFFECT_PROGRAMS[effect].includes(e.program)).reduce((a, e) => a + e.ms, 0);
        this.results.compile.push({ where: "page", what: `${effect}'s programs (${EFFECT_PROGRAMS[effect].join(", ")}), one by one, waiting`, ms, note: "the page is held up for all of it" });
      }
      const slowest = each.reduce((a, e) => (e.ms > a.ms ? e : a));
      this.results.compile.push({ where: "page", what: "every program, one by one, waiting", ms: each.reduce((a, e) => a + e.ms, 0), note: `slowest: ${slowest.program}, ${slowest.ms.toFixed(1)} ms` });
      const par = new GpuEngine(document.createElement("canvas")), p = await par.compileParallel(`p${Math.random()}`);
      par.dispose();
      this.results.compile.push({ where: "page", what: "every program at once (KHR_parallel_shader_compile)", ms: p.wallMs, note: p.parallel ? `the page is held up ${p.blockedMs.toFixed(1)} ms of it` : "extension missing: held up for all of it" });
    }
    await this.ensureWorkerGpu(true);
  }

  private async stepTransfers() {
    for (const size of this.results.sizes) {
      const { w, h } = size;
      await this.source(w, h);
      // a worker with no OffscreenCanvas 2D can neither read an ImageBitmap's pixels nor make one
      const canvas = !!this.wfacts?.offscreen2d, skipped = (what: string) => this.results.transfers.push({ what: `${what} (skipped: no OffscreenCanvas 2D in a worker)`, w, h, pageMs: NaN, totalMs: NaN, workerMs: NaN });
      const run = async (what: string, payload: () => Promise<{ value: unknown; transfer: Transferable[] }>, back: "none" | "bitmap" | "buffer") => {
        const p = await payload(), t0 = now(), id = this.worker!.id();
        const answer = this.worker!.ask<Extract<FromWorker, { t: "echo" }>>({ t: "echo", id, payload: p.value, back, w, h }, p.transfer);
        const pageSend = now() - t0, m = await answer;
        if (m.error) throw new Error(`${what}: ${m.error}`);
        let pageBack = 0;
        if (m.bitmap) pageBack = this.displayBitmap(m.bitmap);
        if (m.buffer) pageBack = this.displayPixels(new Uint8ClampedArray(m.buffer), w, h);
        this.results.transfers.push({ what, w, h, pageMs: pageSend + pageBack, totalMs: now() - t0, workerMs: m.inMs + m.outMs });
      };
      const bitmapIn = "to the worker: an ImageBitmap (transferred), read to pixels there", bitmapBack = "back: an ImageBitmap (transferred), shown with bitmaprenderer";
      if (canvas) await run(bitmapIn, async () => { const b = await createImageBitmap(new ImageData(this.src!.data.slice(), w, h)); return { value: b, transfer: [b] }; }, "none");
      else skipped(bitmapIn);
      await run("to the worker: pixels, copied", async () => ({ value: this.src!.data.buffer, transfer: [] }), "none");
      await run("to the worker: pixels, transferred", async () => { const c = this.src!.data.slice(); return { value: c.buffer, transfer: [c.buffer] }; }, "none");
      if (canvas) await run(bitmapBack, async () => ({ value: null, transfer: [] }), "bitmap");
      else skipped(bitmapBack);
      await run("back: pixels (transferred), shown with putImageData", async () => ({ value: null, transfer: [] }), "buffer");
      if (this.gpu) {
        const t0 = now();
        this.gpu.setSource(this.src!.data, w, h);
        this.gpu.sync();
        this.results.transfers.push({ what: "to the page's GPU: pixels uploaded, with mipmaps", w, h, pageMs: now() - t0, totalMs: now() - t0, workerMs: 0 });
        this.gpu.run(["focus"], [DEFAULTS.focus], 1);
        this.gpu.sync();
        const r = this.gpu.readback();
        this.results.transfers.push({ what: "from the page's GPU: the whole result read back (readPixels)", w, h, pageMs: r.ms, totalMs: r.ms, workerMs: 0 });
      }
      this.publish();
    }
  }

  private async stepEffect(effect: EffectId, label: SizeLabel, layersN: number, engine: EngineName) {
    const size = this.results.sizes.find((s) => s.label === label)!;
    const row = (values: Partial<EffectRow>): EffectRow => ({ effect, engine, size: label, w: size.w, h: size.h, layers: layersN, runs: 0, totalMs: NaN, computeMs: NaN, pageMs: NaN, frameGapMs: NaN, longTaskMs: null, note: "", ...values });
    const missing = await this.unavailable(engine);
    if (missing) { this.results.effects.push(row({ note: `skipped: ${missing}` })); return; }
    await this.source(size.w, size.h);
    const layers = Array.from({ length: layersN }, () => effect), settings = layers.map((e) => DEFAULTS[e]), opacity = layersN > 1 ? 0.85 : 1;
    const totals: number[] = [], computes: number[] = [], pages: number[] = [];
    // once to warm up (code, buffers, textures), then timed until 2.5 s are spent or 5 runs are done (2 at the largest size)
    const warm = await this.once(engine, layers, settings, opacity);
    const monitor = new Monitor();
    monitor.start();
    const t0 = now(), most = label === "max" ? 2 : 5;
    for (let i = 0; i < most && (i < 2 || now() - t0 < 2500); i++) {
      const r = await this.once(engine, layers, settings, opacity);
      totals.push(r.totalMs); computes.push(r.computeMs); pages.push(r.pageMs);
      await frame();
    }
    const watched = await monitor.stop();
    let computeMs = median(computes);
    if (engine === "gpu" || engine === "gpu-worker") computeMs = await this.gpuBatched(engine, layers, settings, opacity, label === "max" ? 2 : 4);
    this.results.effects.push(row({ runs: totals.length, totalMs: median(totals), computeMs, pageMs: median(pages), frameGapMs: watched.frameGapMs, longTaskMs: watched.longTaskMs, note: `first render ${warm.totalMs.toFixed(1)} ms` }));
  }

  private async stepDrag(effect: EffectId, engine: EngineName) {
    const drag = DRAG[effect], note = `${drag.key} ${drag.from} to ${drag.to}`;
    const missing = await this.unavailable(engine);
    if (missing) { this.results.drag.push({ effect, engine, updatesPerSecond: NaN, frameGapMs: NaN, longTaskMs: null, note: `skipped: ${missing}` }); return; }
    const size = this.results.sizes.find((s) => s.label === "draft")!;
    await this.source(size.w, size.h);
    const value = (t: number) => drag.from + (drag.to - drag.from) * (0.5 - 0.5 * Math.cos(t / 400)); // a hand moving the slider back and forth
    const settingsAt = (t: number) => [{ ...DEFAULTS[effect], [drag.key]: value(t) }];
    await this.once(engine, [effect], settingsAt(0), 1); // warm
    const monitor = new Monitor(), totals: number[] = [], computes: number[] = [];
    monitor.start();
    const t0 = now();
    let done = 0;
    if (engine === "gpu") { // drawn in each frame, as a slider's input would be; the GPU is never waited for
      while (now() - t0 < 2500) {
        const t = await frame();
        this.gpu!.run([effect], settingsAt(t - t0), 1);
        this.gpu!.present();
        done++;
      }
      this.gpu!.sync();
    } else if (engine === "page") {
      while (now() - t0 < 2500) { const t = await frame(); const r = await this.once(engine, [effect], settingsAt(t - t0), 1); totals.push(r.totalMs); computes.push(r.computeMs); done++; }
    } else { // one render in flight; each new one takes the slider's value when it starts
      while (now() - t0 < 2500) { const r = await this.once(engine, [effect], settingsAt(now() - t0), 1); totals.push(r.totalMs); computes.push(r.computeMs); done++; }
    }
    const seconds = (now() - t0) / 1000, watched = await monitor.stop();
    const each = totals.length ? `; each update ${median(totals).toFixed(1)} ms, of which the engine ${median(computes).toFixed(1)} ms (medians)` : "";
    this.results.drag.push({ effect, engine, updatesPerSecond: done / seconds, frameGapMs: watched.frameGapMs, longTaskMs: watched.longTaskMs, note: note + each });
  }

  private async stepBlurs() {
    const size = this.results.sizes.find((s) => s.label === "full")!;
    await this.source(size.w, size.h);
    for (const sigma of [4, 16, 64]) {
      let reference: Uint8ClampedArray | null = null;
      const add = (method: string, where: "worker" | "page", ms: number, sample: Uint8ClampedArray | null, note = "") => {
        this.results.blurs.push({ method, where, sigma, w: size.w, h: size.h, ms, diff: sample && reference && sample !== reference ? compare(sample, reference) : "", note });
        this.publish();
      };
      for (const method of ["gaussian", "box3", "canvas"] as const) {
        const name = method === "gaussian" ? "Gaussian, full kernel (CPU)" : method === "box3" ? "three box blurs, running sums (CPU)" : "canvas filter blur() on an OffscreenCanvas";
        if (method === "gaussian" && sigma > 16) { add(name, "worker", NaN, null, "skipped: its cost grows with σ"); continue; }
        if (method === "canvas" && !this.wfacts?.canvasFilter) { add(name, "worker", NaN, null, "no canvas filter in a worker here"); continue; }
        const m = await this.worker!.ask<Extract<FromWorker, { t: "blur-done" }>>({ t: "blur", id: this.worker!.id(), sigma, method });
        const sample = m.sample ? new Uint8ClampedArray(m.sample) : null;
        if (method === "gaussian") reference = sample;
        add(name, "worker", m.ms, sample, m.error ?? "");
      }
      // the canvas filter on the page, where the browser has one
      const c = document.createElement("canvas");
      c.width = size.w; c.height = size.h;
      const x = c.getContext("2d")!;
      if ("filter" in x) {
        const from = document.createElement("canvas");
        from.width = size.w; from.height = size.h;
        from.getContext("2d")!.putImageData(new ImageData(this.src!.data.slice(), size.w, size.h), 0, 0);
        const t0 = now();
        x.filter = `blur(${sigma}px)`;
        const ignored = x.filter === "none";
        x.drawImage(from, 0, 0);
        const sample = x.getImageData(0, 0, size.w, size.h).data, ms = now() - t0;
        add("canvas filter blur() on the page", "page", ms, ignored ? null : sample, ignored ? "the filter is ignored" : "the page is held up for all of it");
        c.width = from.width = 1;
      } else add("canvas filter blur() on the page", "page", NaN, null, "no canvas filter here");
      if (this.gpu) {
        for (const kind of ["gauss", "pyramid"] as const) {
          this.gpu.blur(kind, sigma); this.gpu.sync();
          const t0 = now();
          for (let i = 0; i < 4; i++) this.gpu.blur(kind, sigma);
          this.gpu.sync();
          const ms = (now() - t0) / 4;
          add(kind === "gauss" ? "Gaussian, full kernel (GPU)" : "down-and-up pyramid (GPU)", "page", ms, this.gpu.readback().data, "GPU time per blur");
        }
      }
    }
  }

  /** The same effect from the CPU and the GPU, at draft size: how far apart the two pictures are. */
  private async stepParity() {
    if (!this.gpu) return;
    const size = this.results.sizes.find((s) => s.label === "draft")!;
    await this.source(size.w, size.h);
    for (const effect of EFFECT_IDS) this.results.parity.push({ effect, size: `${size.w}×${size.h}`, diff: this.parity(effect) });
  }
  /** How far the CPU's and the GPU's pictures of an effect are apart: pixel by pixel, in 16 px blocks, and (for the
   *  effects that sample a grid of the picture first) in that grid, whose small differences error diffusion grows. */
  private parity(effect: EffectId) {
    const w = this.src!.width, h = this.src!.height, cpu = this.cpuPicture(effect), gpu = this.gpuPicture(effect);
    let line = `pixels: ${compare(cpu, gpu)}; 16 px blocks: ${compareBlocks(cpu, gpu, w, h, 16)}`;
    if (effect === "halftone" || effect === "dither") {
      const { cols, rows } = gridSize(effect, w, h, DEFAULTS[effect]);
      line += `; the sampled ${cols}×${rows} grids: ${compare(sampleGrid(this.levels, cols, rows), this.gpu!.sampleGrid(cols, rows))}`;
    }
    return line;
  }
  private cpuPicture(effect: EffectId) {
    const out = new Uint8ClampedArray(this.src!.width * this.src!.height * 4), p = prepare(effect, this.levels, DEFAULTS[effect]);
    for (const stage of STAGES[effect]) runStage(p, stage, out, 0, stageRows(p, stage));
    return out;
  }
  private gpuPicture(effect: EffectId) {
    this.gpu!.run([effect], [DEFAULTS[effect]], 1);
    return this.gpu!.readback().data;
  }

  private async stepMemory(kind: string) {
    if (this.srcSize) { // let every copy of the test picture go first, the worker's too
      this.src = null; this.levels = []; this.srcSize = "";
      this.gpu?.dropAll();
      await this.startWorker();
    }
    let largest = "none", fail = "none of these", note = "";
    for (const side of MEMORY_SIDES) {
      const w = side, h = Math.round((side * 3) / 4);
      if (this.o.cancelled()) { note = "stopped"; break; }
      this.o.onProgress({ step: `memory: ${MEMORY[kind]} at ${w}×${h}`, done: this.cursor, total: this.plan.length });
      this.probe = { kind: MEMORY[kind], largestOk: largest, trying: `${w}×${h}` };
      this.store(true);
      const r = await this.tryMemory(kind, w, h);
      if (!r.ok) { fail = `${w}×${h}`; note = r.error; break; }
      largest = `${w}×${h}`;
      await pause(50);
    }
    this.results.memory.push({ kind: MEMORY[kind], largestOk: largest, firstFail: fail, note });
  }
  private async tryMemory(kind: string, w: number, h: number): Promise<{ ok: boolean; error: string }> {
    if (kind.startsWith("worker-")) {
      if (kind === "worker-canvas" && !this.wfacts?.offscreen2d) return { ok: false, error: "no OffscreenCanvas 2D in a worker" };
      try {
        const m = await this.worker!.ask<Extract<FromWorker, { t: "memory-done" }>>({ t: "memory", id: this.worker!.id(), w, h, kind: kind.slice(7) as "picture" | "paint" | "canvas" }, [], 120_000);
        return { ok: m.ok, error: m.error };
      } catch (error) { await this.startWorker(); return { ok: false, error: String(error).slice(0, 120) }; }
    }
    if (kind === "page-canvas") {
      try {
        const c = document.createElement("canvas");
        c.width = w; c.height = h;
        const x = c.getContext("2d");
        if (!x) return { ok: false, error: "no 2d context" };
        x.fillStyle = "#c86432"; x.fillRect(0, 0, w, h);
        const d = x.getImageData(w - 1, h - 1, 1, 1).data, ok = d[0] === 200 && d[3] === 255;
        c.width = c.height = 1;
        return { ok, error: ok ? "" : `read back ${Array.from(d).join(",")}` };
      } catch (error) { return { ok: false, error: String(error).slice(0, 120) }; }
    }
    if (!this.gpu) return { ok: false, error: "no WebGL2 on the page" };
    return this.gpu.fits(w, h, kind === "gpu-paint" ? "paint" : "halftone", kind === "gpu-paint" ? DEFAULTS.paint : DEFAULTS.halftone);
  }

  // ---------------------------------------------------------- a look at one effect

  /** Draws one effect at draft size on a worker and on the page's GPU, side by side, and says how far apart they are. */
  async show(effect: EffectId): Promise<string> {
    await this.ensureReady();
    const size = this.results.sizes.find((s) => s.label === "draft")!;
    await this.source(size.w, size.h);
    const cpu = await this.once("worker", [effect], [DEFAULTS[effect]], 1);
    if (!this.gpu) return `${effect}: worker ${cpu.totalMs.toFixed(1)} ms; no WebGL2 here`;
    const gpu = await this.once("gpu", [effect], [DEFAULTS[effect]], 1);
    const apart = this.parity(effect);
    this.gpu.present(); // the GPU's picture on screen again (parity drew it off screen)
    return `${effect} at ${size.w}×${size.h}: worker ${cpu.totalMs.toFixed(1)} ms, GPU ${gpu.totalMs.toFixed(1)} ms. CPU and GPU pictures, ${apart}`;
  }

  dispose() { this.worker?.terminate(); for (const h of this.helpers) h.terminate(); this.gpu?.dispose(); }
}

/** The page's first font family (a web font of the site's own), for the worker's font test. */
function pageFamily(): string | null {
  return getComputedStyle(document.body).fontFamily.split(",")[0]?.trim() || null;
}

/** A web font of this site's own (same origin), for the worker's font test. */
function fontUrl(): string | null {
  const entry = performance.getEntriesByType("resource").find((e) => /\.woff2(\?|$)/.test(e.name));
  return entry?.name ?? null;
}
