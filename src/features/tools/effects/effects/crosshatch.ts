import { ribbonShapes, vectorArt } from "../engine/helpers/vector";
import { lightMarks } from "../engine/colour";
import { choice, type Effect, type EffectInput, num } from "../engine/effect";
import type { Gpu } from "../engine/gpu/gpu";
import { bilinear, blur, blur3, clamp01, smooth, steadyTone } from "../engine/grid";
import { flowField, streams } from "../engine/helpers/flow";
import { type Kept, keptLaidOut } from "../engine/helpers/kept";
import { drawRibbons, type Point, type Ribbon, SHADERS as RIBBON_SHADERS } from "../engine/helpers/lines";
import { offGround } from "../engine/helpers/off-ground";
import { readGrid } from "../engine/helpers/read";
import { fieldEAOf } from "../engine/helpers/tone-ea";
import { mulberry32 } from "../engine/random";

// Crosshatch: pen hatching that adds a direction as the tone darkens. Ported from his final `hatch` (the Nov 29 fix,
// effects.js at dd71277): the tone read edge-aware so a subject keeps its outline, eased so mid tones keep paper; the
// first layer runs along the forms (evenly spaced flow lines), the darker ones cross it straight, as an engraver models
// a cheek; on a plain ground the ground takes one light layer so a pale subject reads against it. Hand breaks the lines
// into short strokes that waver; Ruled keeps them whole. His first layer ran its calm areas a quarter turn off Angle,
// across his comment's intent and parallel to the second layer there; ours runs them at Angle, so the layers cross.

/** When each layer starts, by how many there are: a cell's ink past a layer's start brings that layer in. */
const STARTS = [[0.18], [0.2, 0.55], [0.18, 0.45, 0.7], [0.16, 0.38, 0.58, 0.78]];
/** Each layer's turn from Angle, degrees: the first follows the forms and is level at Angle where the picture is calm. */
const TURN = [0, 90, -30, 60];

/** The ground's light layer on a plain ground: a pale subject keeps its paper against it. */
function groundLayer(grid: Uint8Array, cov: Float32Array, cols: number, rows: number): void {
  const D = offGround(grid, cols, rows);
  if (!D) return;
  const Db = blur(D, cols, rows, Math.max(1, Math.round(rows / 90))), ds = Db.slice().sort(), thr = Math.max(0.05, 0.3 * ds[Math.floor(ds.length * 0.97)]);
  // the subject's regions; one that reaches near both opposite sides, or is only a little off the ground, is ground the fit missed (a lit floor)
  const label = new Int32Array(Db.length).fill(-1), ground: boolean[] = [], stack: number[] = [], bx = Math.ceil(cols * 0.1), by = Math.ceil(rows * 0.1);
  for (let i0 = 0; i0 < Db.length; i0++) {
    if (label[i0] >= 0 || Db[i0] < thr * 0.8) continue;
    const id = ground.length;
    let sides = 0, sum = 0, count = 0;
    label[i0] = id;
    stack.push(i0);
    while (stack.length) {
      const k = stack.pop()!, x = k % cols, y = (k / cols) | 0;
      sum += Db[k];
      count++;
      sides |= (x < bx ? 1 : 0) | (x >= cols - bx ? 2 : 0) | (y < by ? 4 : 0) | (y >= rows - by ? 8 : 0);
      for (const q of [x > 0 ? k - 1 : -1, x < cols - 1 ? k + 1 : -1, y > 0 ? k - cols : -1, y < rows - 1 ? k + cols : -1])
        if (q >= 0 && label[q] < 0 && Db[q] >= thr * 0.8) {
          label[q] = id;
          stack.push(q);
        }
    }
    ground.push((sides & 3) === 3 || (sides & 12) === 12 || sum / count < thr * 1.6);
  }
  for (let i = 0; i < cov.length; i++) {
    const g = label[i] >= 0 && ground[label[i]] ? 1 : 1 - smooth(thr * 0.5, thr * 1.1, Db[i]);
    cov[i] = Math.max(cov[i], g * 0.32);
  }
}

/** What the layout hangs on. Not Weight: the ribbons are laid out at Weight 1 and widened when drawn (weighted). */
type Look = { detail: number; levels: number; angle: number; hand: boolean; contrast: number; light: number; marksLight: boolean; seed: number; W: number; H: number };

async function layOut(grid: Uint8Array, cols: number, rows: number, look: Look, checkpoint: (progress: number) => Promise<void>): Promise<Ribbon[]> {
  const { W, H } = look, sp = H / Math.max(6, Math.round(look.detail)), T0 = fieldEAOf(grid, cols, rows), C0 = new Float32Array(T0.length);
  for (let i = 0; i < T0.length; i++) {
    const t = clamp01((T0[i] - 0.5) * look.contrast + 0.5 + look.light), c = look.marksLight ? t : 1 - t;
    C0[i] = c * c * (1.35 - 0.35 * c); // eased: the mid tones lighter, the darks kept
  }
  if (!look.marksLight) groundLayer(grid, C0, cols, rows);
  const cov = blur(C0, cols, rows, 1), at = (x: number, y: number) => bilinear(cov, cols, rows, (x / W) * cols, (y / H) * rows);
  const starts = STARTS[Math.min(4, Math.max(1, Math.round(look.levels))) - 1], hand = look.hand, r = mulberry32(look.seed * 977 + 11);
  const hw0 = sp * 0.5 * 0.3, step = Math.max(sp * 0.35, H / 1200), R = Math.hypot(W, H) / 2 + sp, cx = W / 2, cy = H / 2, minRun = sp * 1.1;
  const width = (t: number, c: number, env: number) => hw0 * smooth(t, t + 0.14, c) * (0.8 + 0.75 * clamp01((c - t) / (1 - t)) ** 2) * Math.sqrt(Math.max(0, env));
  const paths: Ribbon[] = [];
  await checkpoint(0.3 / starts.length); // the tone read; the flow lines next
  { // the first layer, along the forms
    const t = starts[0], gr = Math.min(rows, 160), gc = Math.max(8, Math.round((gr * W) / H));
    const resampled = new Float32Array(gc * gr);
    for (let y = 0; y < gr; y++) for (let x = 0; x < gc; x++) resampled[y * gc + x] = bilinear(cov, cols, rows, ((x + 0.5) / gc) * cols, ((y + 0.5) / gr) * rows);
    const D = flowField(blur3(resampled, gc, gr, Math.max(1, Math.round(gr * 0.012))), gc, gr, Math.max(1, Math.round(gr * 0.02)), 0.15, (look.angle * Math.PI) / 180);
    for (const p of streams(D, gc, gr, W, H, () => sp, sp, 0.7)) {
      const m = p.length / 2;
      let top: Point[] = [], bot: Point[] = [], len = 0, u0 = 0, u1 = hand ? sp * (7 + r() * 14) : 1e9, run = 0;
      const flush = () => {
        if (top.length > 1 && run >= minRun) paths.push([top, bot]);
        top = [];
        bot = [];
        run = 0;
      };
      for (let i = 0; i < m; i++) {
        const X = p[i * 2], Y = p[i * 2 + 1], ia = Math.max(0, i - 1) * 2, ib = Math.min(m - 1, i + 1) * 2, tx = p[ib] - p[ia], ty = p[ib + 1] - p[ia + 1], tl = Math.hypot(tx, ty) || 1;
        if (i) len += Math.hypot(X - p[i * 2 - 2], Y - p[i * 2 - 1]);
        if (hand && len > u1) {
          flush();
          u0 = len + sp * (0.15 + r() * 0.7);
          u1 = u0 + sp * (7 + r() * 14);
        }
        if (len < u0) continue;
        const env = hand ? Math.min(1, (len - u0) / (1.6 * sp), (u1 - len) / (1.6 * sp)) : 1, h = width(t, at(X, Y), env);
        if (h < hw0 * 0.08) {
          flush();
          continue;
        }
        if (top.length) run += Math.hypot(X - p[i * 2 - 2], Y - p[i * 2 - 1]);
        const nx = -ty / tl, ny = tx / tl;
        top.push([X + h * nx, Y + h * ny]);
        bot.push([X - h * nx, Y - h * ny]);
      }
      flush();
    }
  }
  for (let li = 1; li < starts.length; li++) { // the darker layers, straight across it
    await checkpoint(li / starts.length);
    const t = starts[li];
    const a = ((look.angle + TURN[li]) * Math.PI) / 180, ca = Math.cos(a), sa = Math.sin(a);
    for (let v = -R + (hand ? r() : (li * 0.382) % 1) * sp; v <= R; v += sp)
      for (let u = -R - (hand ? r() * 6 * sp : 0); u < R; ) {
        const u1 = hand ? u + sp * (7 + r() * 14) : R + step, dv = hand ? (r() - 0.5) * 0.14 * sp : 0, tilt = hand ? (r() - 0.5) * 0.014 : 0, ph = r() * 6.283, amp = hand ? sp * 0.045 : 0;
        let top: Point[] = [], bot: Point[] = [];
        const flush = () => { // no lone ticks
          if (top.length > 1 && (top.length - 1) * step >= minRun) paths.push([top, bot]);
          top = [];
          bot = [];
        };
        for (let uu = u; uu <= u1; uu += step) {
          const off = v + dv + (uu - u) * tilt + amp * Math.sin(uu / (sp * 3.1) + ph), X = cx + uu * ca - off * sa, Y = cy + uu * sa + off * ca;
          if (X < -sp || Y < -sp || X > W + sp || Y > H + sp) {
            flush();
            continue;
          }
          const env = hand ? Math.min(1, (uu - u) / (1.6 * sp), (u1 - uu) / (1.6 * sp)) : 1, h = width(t, at(X, Y), env);
          if (h < hw0 * 0.08) {
            flush();
            continue;
          }
          top.push([X + h * sa, Y - h * ca]);
          bot.push([X - h * sa, Y + h * ca]);
        }
        flush();
        u = u1 + (hand ? sp * (0.15 + r() * 0.7) : 0);
      }
  }
  return paths;
}

/**
 * Ribbons laid out at Weight 1 at `size`: each pair of edge points moved out from their middle `size` times as far.
 * Where a line breaks for being too thin hangs on its width against the base width, which Weight scales alike, so the
 * lines are the ones a layout at `size` would draw.
 */
function weighted(ribbons: readonly Ribbon[], size: number): Ribbon[] {
  return ribbons.map(([top, bot]) => {
    const t: Point[] = [], b: Point[] = [];
    for (let i = 0; i < top.length; i++) {
      const [x0, y0] = top[i], [x1, y1] = bot[i], mx = (x0 + x1) / 2, my = (y0 + y1) / 2, hx = ((x0 - x1) / 2) * size, hy = ((y0 - y1) / 2) * size;
      t.push([mx + hx, my + hy]);
      b.push([mx - hx, my - hy]);
    }
    return [t, b];
  });
}

const kept: Kept<Ribbon[]> = new WeakMap();

/**
 * The hatching for a layer as ribbons over the full render's frame (also what its SVG draws), laid out between
 * checkpoints. A drag of Weight only widens the kept layout.
 */
export async function hatching(gpu: Gpu, input: Pick<EffectInput, "source" | "full" | "tone" | "colours" | "values" | "seed" | "checkpoint">): Promise<Ribbon[]> {
  const { width: W, height: H } = input.full, { values } = input, tone = steadyTone(input.tone), detail = num(values, "detail"), sp = H / Math.max(6, Math.round(detail));
  const cols = Math.max(8, Math.round(W / (sp / 3))), rows = Math.max(8, Math.round(H / (sp / 3))), grid = readGrid(gpu, input.source, cols, rows);
  const look: Look = { detail, levels: num(values, "levels"), angle: num(values, "angle"), hand: choice(values, "pen") === "hand", contrast: tone.contrast, light: tone.light, marksLight: lightMarks(input.colours, tone.invert), seed: input.seed, W, H };
  const laid = await keptLaidOut(kept, grid, JSON.stringify(look), () => layOut(grid, cols, rows, look, input.checkpoint ?? (async () => {})));
  return weighted(laid, num(values, "size"));
}

const crosshatch: Effect = {
  shaders: RIBBON_SHADERS,
  async render(gpu, input) {
    return drawRibbons(gpu, input.colours.paper, await hatching(gpu, input), input.colours.ink, input.size, input.full);
  },
  async vector(gpu, input) {
    return vectorArt(input.full, input.colours.paper, [{ kind: "polygons", fill: input.colours.ink, polygons: ribbonShapes(await hatching(gpu, input)) }]);
  },
};

export default crosshatch;
