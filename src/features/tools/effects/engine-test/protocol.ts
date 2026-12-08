/*
 * THROWAWAY: Image Effects ticket 03, the engine test. Ticket 04 deletes this folder.
 * The messages between the test page and its workers.
 */
import type { EffectId, Settings } from "./cpu";
import type { CompileTiming, GpuFacts } from "./gpu";

export type RunTiming = {
  /** Wall time in the worker, from the request to the result being ready to send. */
  totalMs: number;
  pyramidMs: number;
  prepareMs: number;
  /** The row stages; for a split run, wall time including the copies to and from the helpers. */
  stagesMs: number;
  /** For a split run: the slowest helper's own compute time, summed over stages. */
  bandsComputeMs?: number;
  blendMs: number;
  /** Turning the result into what is sent back (an ImageBitmap, or a buffer). */
  outputMs: number;
};

export type WorkerFacts = {
  offscreen: boolean; offscreen2d: boolean; offscreenWebgl2: boolean; fillText: boolean; fontFace: boolean; workerFonts: boolean;
  pageFontVisible: string; fontLoaded: string; canvasFilter: boolean; createImageBitmap: boolean; nestedWorkers: boolean; hardwareConcurrency: number;
};

export type ToWorker =
  | { t: "hello" }
  | { t: "facts"; fontUrl: string | null; pageFamily: string | null }
  | { t: "source"; id: number; w: number; h: number; photo?: ImageBitmap; wantBuffer: boolean }
  | { t: "run"; id: number; mode: "one" | "split"; bands: number; layers: EffectId[]; settings: Settings[]; opacity: number; output: "bitmap" | "buffer" | "none" }
  | { t: "gpu-init"; nonce: string }
  | { t: "gpu-run"; id: number; layers: EffectId[]; settings: Settings[]; opacity: number; reps: number; output: "bitmap" | "none"; readback: boolean }
  | { t: "blur"; id: number; sigma: number; method: "box3" | "gaussian" | "canvas" }
  | { t: "memory"; id: number; w: number; h: number; kind: "picture" | "paint" | "canvas" }
  | { t: "echo"; id: number; payload: unknown; back: "none" | "bitmap" | "buffer"; w: number; h: number }
  /** To the engine: one end of a channel to each helper. To a helper: its end of the channel to the engine. */
  | { t: "helpers"; ports: MessagePort[] }
  | { t: "port"; port: MessagePort };

export type FromWorker =
  | { t: "ready"; hardwareConcurrency: number }
  | { t: "helpers-ready"; n: number }
  | { t: "facts"; facts: WorkerFacts }
  | { t: "source"; id: number; makeMs: number; pyramidMs: number; buffer?: ArrayBuffer }
  | { t: "done"; id: number; timing: RunTiming; bitmap?: ImageBitmap; buffer?: ArrayBuffer; error?: string }
  | { t: "gpu-ready"; facts: GpuFacts | null; compile: CompileTiming; parallel: { wallMs: number; blockedMs: number; parallel: boolean } | null; uploadMs: number; error?: string }
  | { t: "gpu-done"; id: number; firstMs: number; batchedMs: number; issueMs: number; presentMs: number; readbackMs: number; bitmap?: ImageBitmap; error?: string }
  | { t: "blur-done"; id: number; ms: number; error?: string; sample?: ArrayBuffer }
  | { t: "memory-done"; id: number; ok: boolean; ms: number; error: string }
  | { t: "echo"; id: number; inMs: number; bitmap?: ImageBitmap; buffer?: ArrayBuffer; outMs: number; error?: string };

/** A band of rows for a helper: the effect's prepared data, cut to what the band reads. */
export type ToBand = {
  t: "band"; id: number; stage: "kuwahara" | "draw";
  effect: EffectId; width: number; height: number; seed: number; n: Record<string, number>;
  a: Record<string, Float32Array | Uint8ClampedArray | Uint8Array>;
  /** Arrays sent as a window of rows: where the window starts and how long a full array is. */
  windows: { key: string; from: number; length: number }[];
  y0: number; y1: number;
};
export type FromBand = { t: "band-done"; id: number; rows: Float32Array | Uint8ClampedArray; ms: number };

export type { EffectId, Settings };
