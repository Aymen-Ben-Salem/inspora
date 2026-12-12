import { choice, type Effect, num } from "../engine/effect";
import { windowOf } from "../engine/gpu/passes";
import { smooth } from "../engine/grid";
import { averagedMain } from "../engine/helpers/averaged";
import { TONED_SHADERS, tonedPicture } from "../engine/helpers/toned";
import { mulberry32 } from "../engine/random";

// Paper: the picture printed on a sheet that was crumpled, folded or wrinkled and smoothed flat again, lit from the
// side (Light) so every crease shows, inside a Margin of the sheet's own white. Ported from his `drawPaperFix` (his
// Nov 29 fix, effects.js at dd71277): a facet turned to the light catches a matte sheen that shows on dark ink too,
// one turned away goes deeper, and a ridge cracks the ink to white. The creases are laid on a grid of slopes (at most
// 1.3 megapixels) from the seed, kept until the sheet changes; each pixel lights the sheet and its fibre on the GPU,
// the print shifted a little by the slope under it.

/** The most cells the crease grid has: a larger frame lays it coarser and reads it between its cells. */
const MOST = 1.3e6;

const SHEET = `
uniform sampler2D u_pic; // the toned picture inside the margin, at the size drawn
uniform sampler2D u_folds; // the crease grid: the sheet's slope across and down, and its ridges
uniform sampler2D u_noise;
uniform vec2 u_full;
uniform vec3 u_light; // toward the light
uniform vec4 u_inner; // the margin's width, the picture's width and height, max(W, H) × 0.001
uniform float u_k; // Depth: the slope's scale
uniform float u_depth;
vec3 lin(vec3 c) { return mix(c / 12.92, pow((c + 0.055) / 1.055, vec3(2.4)), step(0.04045, c)); }
vec3 srgb(vec3 v) { v = clamp(v, 0.0, 1.0); return mix(v * 12.92, 1.055 * pow(v, vec3(1.0 / 2.4)) - 0.055, step(0.0031308, v)); }
vec3 sheet(vec2 at) {
  vec3 f = bilin(u_folds, (at + 0.5) * vec2(textureSize(u_folds, 0)) / u_full).rgb;
  float fs = u_full.y / 1100.0; // the fibre at a fixed size on the sheet
  float fb = vnoise(u_noise, vec2(at.x / fs * 0.9 + 17.0, at.y / fs * 0.07)) + vnoise(u_noise, vec2(at.x / fs * 0.06 + 3.0, at.y / fs * 0.8 + 29.0)) - 1.0;
  vec2 n = -f.xy * u_k;
  float dt = (dot(n, u_light.xy) + u_light.z) / sqrt(dot(n, n) + 1.0), tl = dt / u_light.z - 1.0;
  // a facet turned to the light catches a matte sheen that shows on dark ink too, one turned away goes deeper
  float shade = max(0.12, 1.0 + min(0.0, tl) * 1.25 + max(0.0, tl) * 0.2) * (1.0 + 0.035 * fb), hi = max(0.0, dt - 0.93) * 3.0 * u_depth, sh = min(0.16, pow(max(0.0, tl), 2.0) * 1.4 * u_depth);
  vec3 pl = vec3(0.9, 0.88, 0.84), v = pl; // the sheet's own white, linear
  vec2 q = at - u_inner.x;
  if (q.x >= 0.0 && q.y >= 0.0 && q.x < u_inner.y && q.y < u_inner.z) {
    vec2 p = clamp(q + f.xy * u_k * u_inner.w, vec2(0.0), u_inner.yz - 1.0); // the print shifted by the slope under it
    vec3 ink = lin(floor(texture(u_pic, (p + 0.5) / u_inner.yz).rgb * 255.0) / 255.0);
    float lift = min(0.75, f.z * 0.55 * u_depth); // a ridge lifts the ink
    v = pl * (ink + (1.0 - ink) * lift);
    v += (pl * 0.55 - v) * max(vec3(0.0), sh * (1.0 - v / (pl * 0.55))); // sheen lifts the darks toward a soft grey
  }
  v *= shade;
  return srgb(v + (1.0 - v) * hi);
}
${averagedMain("sheet")}`;

/** One crease (his `seg`): centred at cx, cy, along ang, len long, reaching R either side, its slope ±amp. */
type Crease = { cx: number; cy: number; ang: number; len: number; R: number; amp: number; taper: boolean };

/**
 * The creases for the seed (his sequence): Folded, Folds long straight folds, alternately across and down, and 40
 * small dents; Wrinkled, `count` wrinkles at about one angle; Crumpled, `count` creases at every angle, the first six
 * large. Each crease of Wrinkled and Crumpled draws the same numbers whatever comes after it, so more Crumple only
 * adds creases at the end.
 */
function creasesOf(gw: number, gh: number, fold: string, count: number, creases: number, seed: number): Crease[] {
  const gm = Math.max(gw, gh), r = mulberry32(seed * 41 + 9), out: Crease[] = [];
  const seg = (cx: number, cy: number, ang: number, len: number, R: number, amp: number, taper: boolean) => out.push({ cx, cy, ang, len, R, amp, taper });
  const sg = () => (r() < 0.55 ? 1 : -1);
  if (fold === "folded") {
    for (let i = 0; i < creases; i++) {
      const across = i % 2 === 0, c = (across ? gh : gw) * (0.22 + 0.56 * r());
      seg(across ? gw / 2 : c, across ? c : gh / 2, (across ? 0 : Math.PI / 2) + (r() - 0.5) * 0.12, gm * 3, gm * 0.12, 0.2 * sg(), false);
    }
    for (let i = 0; i < 40; i++) seg(r() * gw, r() * gh, r() * Math.PI, gm * (0.04 + 0.2 * r() * r()), gm * (0.02 + 0.04 * r()), 0.07 * (0.4 + 0.6 * r()) * sg(), true);
  } else if (fold === "wrinkled") {
    const base = r() * Math.PI;
    for (let i = 0; i < count; i++) {
      const len = gm * (0.04 + 0.22 * r() * r());
      seg(r() * gw, r() * gh, base + (r() - 0.5) * 0.9, len, len * (0.06 + 0.08 * r()), 0.22 * (0.3 + 0.7 * r()) * sg(), true);
    }
  } else {
    for (let i = 0; i < count; i++) {
      const big = i < 6, len = gm * (big ? 0.5 + 0.6 * r() : 0.03 + 0.32 * r() * r()), R = len * (big ? 0.3 : 0.25 + 0.3 * r());
      seg(-0.1 * gw + 1.2 * gw * r(), -0.1 * gh + 1.2 * gh * r(), r() * Math.PI, len, R, (big ? 0.12 : 0.05 + 0.11 * r()) * sg(), true);
    }
  }
  return out;
}

/** The slopes are summed as whole numbers of this, so a crease taken away leaves exactly what was there before it. */
const FIX = 2 ** 22;

/** A laid crease grid: its slopes summed so far, for the next Crumple step to build on, and the grid itself. */
export type Creased = { key: string; n: number; gx: Int32Array; gy: Int32Array; out: Float32Array };

/**
 * Lays one crease into the grid: its slope (sign 1 adds it, -1 takes it away) into gx, gy, or its ridge into cr. Only
 * the cells of its rectangle are visited (along it under len / 2, across it under R, or the ridge's 1.2), each row
 * over its own span.
 */
function lay(gw: number, gh: number, c: Crease, sign: number, gx: Int32Array, gy: Int32Array, cr: Float32Array | null) {
  const ux = Math.cos(c.ang), uy = Math.sin(c.ang), nx = -uy, ny = ux, hl = c.len / 2, reach = cr ? Math.min(c.R, 1.2) : c.R;
  const ex = Math.abs(ux) * hl + Math.abs(nx) * reach, ey = Math.abs(uy) * hl + Math.abs(ny) * reach;
  const x0 = Math.max(0, Math.floor(c.cx - ex)), x1 = Math.min(gw - 1, Math.ceil(c.cx + ex)), y0 = Math.max(0, Math.floor(c.cy - ey)), y1 = Math.min(gh - 1, Math.ceil(c.cy + ey)), ir = 1 / c.R, ih = 1 / hl;
  const sx = sign * nx * FIX, sy = sign * ny * FIX, amp = c.amp, taper = c.taper, crest = Math.min(1, amp * 4);
  for (let j = y0; j <= y1; j++) {
    const py = j + 0.5 - c.cy;
    // the row's span: |px·ux + py·uy| < hl and |px·nx + py·ny| < reach, a cell either side to spare
    let lo = -Infinity, hi = Infinity;
    if (Math.abs(ux) > 1e-9) {
      const p = (-hl - py * uy) / ux, q = (hl - py * uy) / ux;
      lo = Math.min(p, q);
      hi = Math.max(p, q);
    }
    if (Math.abs(nx) > 1e-9) {
      const p = (-reach - py * ny) / nx, q = (reach - py * ny) / nx;
      lo = Math.max(lo, Math.min(p, q));
      hi = Math.min(hi, Math.max(p, q));
    }
    const i0 = Math.max(x0, Math.floor(lo + c.cx - 0.5) - 1), i1 = Math.min(x1, Math.ceil(hi + c.cx - 0.5) + 1);
    for (let i = i0, k = j * gw + i0; i <= i1; i++, k++) {
      const px = i + 0.5 - c.cx, t = Math.abs(px * ux + py * uy) * ih, dd = px * nx + py * ny, ad = Math.abs(dd) * ir;
      if (t >= 1 || ad >= 1) continue;
      if (cr) {
        const a = Math.abs(dd);
        if (a < 1.2) {
          const v = (1 - a / 1.2) * (1 - t) * crest;
          if (v > cr[k]) cr[k] = v;
        }
        continue;
      }
      const w = amp * (taper ? (1 - t) * (1 - t) * (2 - ad) * (1 - ad) * 0.7 : (1 - smooth(0.55, 1, t)) * (1 - smooth(0.35, 1, ad))) * (dd > 0 ? 1 : -1);
      gx[k] += (w * sx) | 0;
      gy[k] += (w * sy) | 0;
    }
  }
}

/**
 * The crease grid on gw × gh, four numbers a cell: slope across, slope down, ridge, 0. Each crease adds a slope of
 * ±amp across it, fading over its reach R and toward its ends (a crumple crease tapers from its middle), and marks a
 * ridge where it folds up. Given the grid before (`from`, whose sums it takes over), a change of Crumple alone adds or
 * takes away only the creases that changed; anything else lays every crease again.
 */
export function creased(gw: number, gh: number, fold: string, cells: number, creases: number, seed: number, from?: Creased): Creased {
  const key = `${gw}x${gh}|${fold}|${creases}|${seed}`, go = from?.key === key && fold !== "folded", was = go ? from.n : 0;
  const n = fold === "folded" ? creases + 40 : Math.round(cells * (fold === "wrinkled" ? 8 : 14)), list = creasesOf(gw, gh, fold, Math.max(n, was), creases, seed);
  const gx = go ? from.gx : new Int32Array(gw * gh), gy = go ? from.gy : new Int32Array(gw * gh);
  for (let i = was; i < n; i++) lay(gw, gh, list[i], 1, gx, gy, null);
  for (let i = n; i < was; i++) lay(gw, gh, list[i], -1, gx, gy, null);
  // the ridges, where a crease folds up and the ink cracks along it: a narrow band, laid again each time
  const cr = new Float32Array(gw * gh);
  for (let i = 0; i < n; i++) if (list[i].amp > 0) lay(gw, gh, list[i], 1, gx, gy, cr);
  const out = new Float32Array(gw * gh * 4);
  for (let k = 0, o = 0; k < gw * gh; k++, o += 4) {
    out[o] = gx[k] / FIX;
    out[o + 1] = gy[k] / FIX;
    out[o + 2] = cr[k];
  }
  return { key, n, gx, gy, out };
}

const kept = new Map<string, Float32Array>();
let last: Creased | undefined;

/** The crease grid (see `creased`), the last two kept, the next Crumple step built on the last one laid. */
export function foldsOf(gw: number, gh: number, fold: string, cells: number, creases: number, seed: number): Float32Array {
  const key = `${gw}x${gh}|${fold}|${cells}|${creases}|${seed}`, found = kept.get(key);
  if (found) return found;
  last = creased(gw, gh, fold, cells, creases, seed, last);
  kept.set(key, last.out);
  if (kept.size > 2) kept.delete(kept.keys().next().value!);
  return last.out;
}

const paper: Effect = {
  shaders: [SHEET, ...TONED_SHADERS],
  render(gpu, input) {
    const { width: W, height: H } = input.full, { values } = input, k = input.size.width / W;
    const mg = Math.round(num(values, "margin") * 0.2 * Math.min(W, H)), iw = Math.max(8, W - 2 * mg), ih = Math.max(8, H - 2 * mg), a0 = W / H, a1 = iw / ih;
    // the picture keeps its shape inside the margin
    const part = a1 < a0 ? { x: (1 - a1 / a0) / 2, y: 0, w: a1 / a0, h: 1 } : { x: 0, y: (1 - a0 / a1) / 2, w: 1, h: a0 / a1 };
    const pic = tonedPicture(gpu, { ...input, source: windowOf(input.source, part) }, Math.max(1, Math.round(iw * k)), Math.max(1, Math.round(ih * (input.size.height / H))));
    const g = Math.min(1, Math.sqrt(MOST / (W * H))), gw = Math.max(4, Math.round(W * g)), gh = Math.max(4, Math.round(H * g));
    const folds = gpu.uploadKept(gw, gh, "rgba32f", foldsOf(gw, gh, choice(values, "fold"), num(values, "cells"), num(values, "creases"), input.seed));
    const la = (num(values, "light") * Math.PI) / 180, el = 0.7, depth = num(values, "depth"), out = gpu.target(input.size.width, input.size.height);
    gpu.draw(SHEET, out, {
      u_pic: pic,
      u_folds: folds,
      u_noise: gpu.noise,
      u_full: [W, H],
      u_light: [Math.cos(la) * Math.cos(el), Math.sin(la) * Math.cos(el), Math.sin(el)],
      u_inner: [mg, iw, ih, Math.max(W, H) * 0.001],
      u_k: 0.25 + depth * 2,
      u_depth: depth,
    });
    gpu.release(pic, folds);
    return out;
  },
};

export default paper;
