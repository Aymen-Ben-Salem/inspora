import { EFFECTS, type EffectModule } from "../effects";
import type { BackgroundDesign, DrawResult } from "./design";
import { BackgroundRenderer, supportsWebGL2 } from "./renderer";

// Stills for tiles (presets, shapes, effects, the contact sheets): one hidden canvas and its renderer draw each
// still, which is then copied into the tile's own 2D canvas, so a page full of tiles holds one WebGL context, not
// one each (one per effects list: the improved effects sheet draws with its own). A small time budget per frame
// keeps a screen of tiles from blocking the page; a still whose programs are still linking waits its turn while
// the others draw. While the GPU has dropped a context, its stills wait for it to come back.

/** How a tile shows its still. */
export type StillView = {
  /**
   * Draw the frame at this many times the tile's size and shrink it into the tile, so glass and lenses look as
   * they do on a full-size background (the effect tiles use 3).
   */
  scale?: number;
  /**
   * Show a patch of that frame magnified with hard pixels instead, where the frame (effect and all) changes most
   * sharply: a texture effect's tile, so its dots, lines and glyphs read at tile size.
   */
  loupe?: boolean;
  /** The effects list to draw with: the improved effects sheet's. The site's own list otherwise. */
  effects?: readonly EffectModule[];
};

type Painter = { canvas: HTMLCanvasElement; renderer: BackgroundRenderer };
type Job = { design: BackgroundDesign; target: HTMLCanvasElement; phase: number; view: StillView; painter: Painter };

const BUDGET_MS = 8;
/** A loupe shows this share of the tile's width and height of the scaled frame, so it magnifies 2.5 times. */
const LOUPE = 1 / 2.5;

/** The hidden canvas and renderer for each effects list; null where the browser gave no context. */
const painters = new Map<readonly EffectModule[], Painter | null>();
const queue: Job[] = [];
let scheduled = false;
/** Where a loupe's frame is read back to find its spot. */
let readBack: HTMLCanvasElement | null = null;

/**
 * Where a loupe looks, as a share of the frame from its top left: of 25 points in the middle of the frame, the
 * one whose surroundings change most sharply, measured as the energy of the colour change between neighbouring
 * pixels. An edge between two colours scores high even at one brightness; a smooth ramp of light, however wide,
 * scores low, as does a flat middle (an effect shown on a blank). Of equals, the one nearest the middle. A large
 * picture is sampled every few pixels, each sample against its own neighbours, so one-pixel textures still count.
 */
export function busiestSpot(rgba: ArrayLike<number>, width: number, height: number): [number, number] {
  let spot: [number, number] = [0.5, 0.5];
  let best = -1;
  const reachX = width / 5;
  const reachY = height / 5;
  const stride = Math.max(1, Math.round(Math.min(width, height) / 100));
  const at = (x: number, y: number, channel: number) =>
    rgba[(Math.min(height - 1, Math.max(0, y)) * width + Math.min(width - 1, Math.max(0, x))) * 4 + channel];
  for (const cx of [0.3, 0.4, 0.5, 0.6, 0.7]) {
    for (const cy of [0.3, 0.4, 0.5, 0.6, 0.7]) {
      let energy = 0;
      let n = 0;
      for (let y = Math.round(cy * height - reachY); y < cy * height + reachY; y += stride) {
        for (let x = Math.round(cx * width - reachX); x < cx * width + reachX; x += stride) {
          for (let channel = 0; channel < 3; channel++) {
            const here = at(x, y, channel);
            energy += (at(x + 1, y, channel) - here) ** 2 + (at(x, y + 1, channel) - here) ** 2;
          }
          n += 1;
        }
      }
      const score = energy / n;
      const nearer = Math.hypot(cx - 0.5, cy - 0.5) < Math.hypot(spot[0] - 0.5, spot[1] - 0.5);
      if (score > best + 1e-9 || (score > best - 1e-9 && nearer)) {
        best = Math.max(best, score);
        spot = [cx, cy];
      }
    }
  }
  return spot;
}

/** Where the frame just drawn on `source` changes most sharply: the loupe's spot. */
function loupeSpot(source: HTMLCanvasElement): readonly [number, number] {
  const { width, height } = source;
  readBack ??= document.createElement("canvas");
  if (readBack.width !== width || readBack.height !== height) Object.assign(readBack, { width, height });
  const g = readBack.getContext("2d", { willReadFrequently: true });
  if (!g) return [0.5, 0.5];
  g.clearRect(0, 0, width, height);
  g.drawImage(source, 0, 0);
  return busiestSpot(g.getImageData(0, 0, width, height).data, width, height);
}

function drawJob(job: Job): DrawResult {
  const { width, height } = job.target;
  const scale = job.view.scale ?? 1;
  const frameWidth = Math.round(width * scale);
  const frameHeight = Math.round(height * scale);
  const result = job.painter.renderer.draw(job.design, { width: frameWidth, height: frameHeight, phase: job.phase, frame: 0 });
  const g = job.target.getContext("2d");
  if (result !== "drawn" || !g) return result;
  const source = job.painter.canvas;
  // read straight after the draw, while the WebGL canvas still holds its picture
  const spot = job.view.loupe ? loupeSpot(source) : null;
  if (spot) {
    const w = width * LOUPE;
    const h = height * LOUPE;
    g.imageSmoothingEnabled = false;
    g.drawImage(source, spot[0] * frameWidth - w / 2, spot[1] * frameHeight - h / 2, w, h, 0, 0, width, height);
    g.imageSmoothingEnabled = true;
  } else if (scale !== 1) {
    g.imageSmoothingQuality = "high";
    g.drawImage(source, 0, 0, frameWidth, frameHeight, 0, 0, width, height);
  } else g.drawImage(source, 0, 0);
  return result;
}

function drain() {
  scheduled = false;
  const started = performance.now();
  let again = false;
  for (const job of queue.splice(0)) {
    if (!job.target.isConnected) continue;
    // a still whose context is lost waits in the queue; the context's return drains it
    if (job.painter.renderer.lost) {
      queue.push(job);
      continue;
    }
    if (performance.now() - started > BUDGET_MS) {
      queue.push(job);
      again = true;
      continue;
    }
    const result = drawJob(job);
    if (result === "waiting" || result === "lost") queue.push(job);
    if (result === "waiting") again = true;
  }
  if (again) schedule();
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
export function queueStill(design: BackgroundDesign, target: HTMLCanvasElement, phase = 0, view: StillView = {}): boolean {
  if (!supportsWebGL2()) return false;
  const effects = view.effects ?? EFFECTS;
  if (!painters.has(effects)) {
    const canvas = document.createElement("canvas");
    const renderer = BackgroundRenderer.create(canvas, { effects });
    renderer?.onContextRestored(schedule);
    painters.set(effects, renderer ? { canvas, renderer } : null);
  }
  const painter = painters.get(effects);
  if (!painter) return false;
  const existing = queue.findIndex((job) => job.target === target);
  if (existing >= 0) queue.splice(existing, 1);
  queue.push({ design, target, phase, view, painter });
  schedule();
  return true;
}
