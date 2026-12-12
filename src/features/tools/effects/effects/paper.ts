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

const kept = new Map<string, Float32Array>();

/**
 * The creases on a grid gw × gh (his `seg`, laid from his sequence for the seed): each adds a slope of ±amp across
 * it, fading over its reach R and toward its ends (a crumple crease tapers from its middle), and marks a ridge where it
 * folds up. Folded: Folds long straight folds, alternately across and down, and 40 small dents; Wrinkled: Crumple × 8
 * wrinkles at about one angle; Crumpled: Crumple × 14 creases at every angle, the first six large. Four numbers a cell:
 * slope across, slope down, ridge, 0.
 */
export function foldsOf(gw: number, gh: number, fold: string, cells: number, creases: number, seed: number): Float32Array {
  const key = `${gw}x${gh}|${fold}|${cells}|${creases}|${seed}`, found = kept.get(key);
  if (found) return found;
  const n = gw * gh, GX = new Float32Array(n), GY = new Float32Array(n), CR = new Float32Array(n), gm = Math.max(gw, gh), r = mulberry32(seed * 41 + 9);
  const seg = (cx: number, cy: number, ang: number, len: number, R: number, amp: number, taper: boolean) => {
    const ux = Math.cos(ang), uy = Math.sin(ang), nx = -uy, ny = ux, hl = len / 2, ex = Math.abs(ux) * hl + Math.abs(nx) * R, ey = Math.abs(uy) * hl + Math.abs(ny) * R;
    const x0 = Math.max(0, Math.floor(cx - ex)), x1 = Math.min(gw - 1, Math.ceil(cx + ex)), y0 = Math.max(0, Math.floor(cy - ey)), y1 = Math.min(gh - 1, Math.ceil(cy + ey)), ir = 1 / R, ih = 1 / hl;
    for (let j = y0; j <= y1; j++)
      for (let i = x0; i <= x1; i++) {
        const px = i + 0.5 - cx, py = j + 0.5 - cy, t = Math.abs(px * ux + py * uy) * ih, dd = px * nx + py * ny, ad = Math.abs(dd) * ir;
        if (t >= 1 || ad >= 1) continue;
        const w = amp * (taper ? (1 - t) * (1 - t) * (2 - ad) * (1 - ad) * 0.7 : (1 - smooth(0.55, 1, t)) * (1 - smooth(0.35, 1, ad))) * (dd > 0 ? 1 : -1), k = j * gw + i;
        GX[k] += w * nx;
        GY[k] += w * ny;
        if (amp > 0 && Math.abs(dd) < 1.2) CR[k] = Math.max(CR[k], (1 - Math.abs(dd) / 1.2) * (1 - t) * Math.min(1, amp * 4)); // a ridge: the ink cracks along it
      }
  };
  const sg = () => (r() < 0.55 ? 1 : -1);
  if (fold === "folded") {
    for (let i = 0; i < creases; i++) {
      const across = i % 2 === 0, c = (across ? gh : gw) * (0.22 + 0.56 * r());
      seg(across ? gw / 2 : c, across ? c : gh / 2, (across ? 0 : Math.PI / 2) + (r() - 0.5) * 0.12, gm * 3, gm * 0.12, 0.2 * sg(), false);
    }
    for (let i = 0; i < 40; i++) seg(r() * gw, r() * gh, r() * Math.PI, gm * (0.04 + 0.2 * r() * r()), gm * (0.02 + 0.04 * r()), 0.07 * (0.4 + 0.6 * r()) * sg(), true);
  } else if (fold === "wrinkled") {
    const base = r() * Math.PI, count = Math.round(cells * 8);
    for (let i = 0; i < count; i++) {
      const len = gm * (0.04 + 0.22 * r() * r());
      seg(r() * gw, r() * gh, base + (r() - 0.5) * 0.9, len, len * (0.06 + 0.08 * r()), 0.22 * (0.3 + 0.7 * r()) * sg(), true);
    }
  } else {
    const count = Math.round(cells * 14);
    for (let i = 0; i < count; i++) {
      const big = i < 6, len = gm * (big ? 0.5 + 0.6 * r() : 0.03 + 0.32 * r() * r()), R = len * (big ? 0.3 : 0.25 + 0.3 * r());
      seg(-0.1 * gw + 1.2 * gw * r(), -0.1 * gh + 1.2 * gh * r(), r() * Math.PI, len, R, (big ? 0.12 : 0.05 + 0.11 * r()) * sg(), true);
    }
  }
  const out = new Float32Array(n * 4);
  for (let k = 0; k < n; k++) out.set([GX[k], GY[k], CR[k]], k * 4);
  kept.set(key, out);
  if (kept.size > 2) kept.delete(kept.keys().next().value!);
  return out;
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
