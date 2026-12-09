import { createEngine, type Engine } from "./client";

// The engine's front door for the page: one worker per call. Effects download inside it as layers use them.

export { type Engine, type EngineReady, showFrame } from "./client";
export type { PictureResult, RenderJob, RenderResult } from "./protocol";

/** Starts the engine in its own worker. */
export function startEngine(): Engine {
  return createEngine(() => new Worker(new URL("./worker.ts", import.meta.url), { type: "module", name: "image-effects" }));
}
