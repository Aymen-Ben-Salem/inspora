import type { BackgroundDesign } from "./design";
import { BackgroundRenderer, supportsWebGL2 } from "./renderer";

// Stills for tiles (presets, shapes, the contact sheet): one hidden canvas and its renderer draw each still,
// which is then copied into the tile's own 2D canvas, so a page full of tiles holds one WebGL context, not one
// each. A small time budget per frame keeps a screen of tiles from blocking the page; a still whose programs
// are still linking waits its turn while the others draw. While the GPU has dropped the context, stills wait
// for it to come back.

type Job = { design: BackgroundDesign; target: HTMLCanvasElement; phase: number };

const BUDGET_MS = 8;

let shared: { canvas: HTMLCanvasElement; renderer: BackgroundRenderer | null } | null = null;
const queue: Job[] = [];
let scheduled = false;

function drain() {
  scheduled = false;
  const renderer = shared?.renderer;
  if (!renderer || renderer.lost) return;
  const started = performance.now();
  for (const job of queue.splice(0)) {
    if (!job.target.isConnected) continue;
    if (performance.now() - started > BUDGET_MS) {
      queue.push(job);
      continue;
    }
    const { width, height } = job.target;
    const result = renderer.draw(job.design, { width, height, phase: job.phase, frame: 0 });
    if (result === "drawn") job.target.getContext("2d")?.drawImage(shared!.canvas, 0, 0);
    else if (result === "waiting" || result === "lost") queue.push(job);
  }
  if (queue.length) schedule();
}

function schedule() {
  if (scheduled) return;
  scheduled = true;
  requestAnimationFrame(drain);
}

/**
 * Draws `design` at `phase` into the tile canvas `target` at its own size, soon rather than now; a newer request
 * for the same tile replaces an older one. False when the browser can't draw WebGL2 (keep the CSS stand-in).
 */
export function queueStill(design: BackgroundDesign, target: HTMLCanvasElement, phase = 0): boolean {
  if (!supportsWebGL2()) return false;
  if (!shared) {
    const canvas = document.createElement("canvas");
    const renderer = BackgroundRenderer.create(canvas);
    renderer?.onContextRestored(schedule);
    shared = { canvas, renderer };
  }
  if (!shared.renderer) return false;
  const existing = queue.findIndex((job) => job.target === target);
  if (existing >= 0) queue.splice(existing, 1);
  queue.push({ design, target, phase });
  schedule();
  return true;
}
