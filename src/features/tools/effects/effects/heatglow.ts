/*
 * Heat glow's heat and colour ramp are derived from the heatmap shader of Paper Shaders
 * (https://github.com/paper-design/shaders, packages/shaders/src/shaders/heatmap.ts), licensed under the Apache License,
 * Version 2.0. Its NOTICE reads:
 *
 *   Paper Shaders
 *   Copyright 2026 Paper
 *   Powered by Paper Shaders:
 *   https://shaders.paper.design
 *
 * Changed from the original: the shader's three blurs of its input picture, its heat (an inner glow weighted round a
 * hot spot, a contour, an outer glow in a band level with it) and its ramp of colours are worked on a photo's subject,
 * keyed off its ground and drawn as an outline round a grid of dots, as a solid silhouette or shaded by its own tones,
 * at the picture's own size; the blurs run as box blurs in WebGL 2 and the analysis on the CPU.
 *
 * Licensed under the Apache License, Version 2.0 (the "License"); you may not use this file except in compliance with
 * the License. You may obtain a copy of the License at http://www.apache.org/licenses/LICENSE-2.0. Unless required by
 * applicable law or agreed to in writing, software distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied. See the License for the specific language
 * governing permissions and limitations under the License.
 */
import { choice, type Effect, num } from "../engine/effect";
import { boxBlur } from "../engine/gpu/passes";
import { bilinear, blur, blur3, clamp01, smooth } from "../engine/grid";
import { averagedMain } from "../engine/helpers/averaged";
import { FIELDS_GLSL } from "../engine/helpers/fields";
import { type Kept, keptFor } from "../engine/helpers/kept";
import { type Key, subjectKey } from "../engine/helpers/key";
import { oklabOfBytes } from "../engine/helpers/oklab";
import { readGrid } from "../engine/helpers/read";

// Heat glow: the subject lifted off its ground and set burning on a dark backdrop, a hot core that cools to the halo
// colour, a bright rim on every line and a soft halo of heat round it. Ported from his `drawHeatGlow` and
// `glowKey_heatglow` as his Nov 29 fix left them (effects.js at dd71277). The picture is fitted into a box Size of the
// frame; within it the subject is keyed off its ground (helpers/key.ts), or on a busy photo is its light, and becomes
// the heat source: an outline round a grid of dots, a solid silhouette, or the silhouette shaded by its tones. That
// analysis runs on the CPU at most 1100 rows tall and is kept while only the heat's settings or the colours change;
// the blurs and the heat run on the GPU on the same grid, which at most sizes is the full render's own pixels.

type Mode = "auto" | "dark" | "light";
type Fill = "dots" | "solid" | "tone";

/** The frame's grid and the picture's box in it: his fw × fh, at most 1100 rows, and pw × ph at (px0, py0). */
export function layoutOf(W: number, H: number, size: number) {
  const fh = Math.min(H, 1100), gs = H / fh, fw = Math.max(8, Math.round(W / gs));
  const pw = Math.max(8, Math.round(fw * size)), ph = Math.max(8, Math.round(fh * size));
  return { fw, fh, gs, pw, ph, px0: Math.round((fw - pw) / 2), py0: Math.round((fh - ph) / 2), Lr: size * H };
}
type Layout = ReturnType<typeof layoutOf>;

/** The heat source: D in the picture's box, how densely it is inked (kG), where it sits and its wide glow G. */
type Source = { D: Float32Array; kG: number; bx0: number; bx1: number; by0: number; by1: number; G: Float32Array; gw: number; gh: number; q: number };

/** Otsu's split of 64 bins: the bin edge, 0..64, with the most variance between the two sides. */
function otsu64(h: Float64Array, count: number): number {
  let sum = 0;
  for (let i = 0; i < 64; i++) sum += i * h[i];
  let wB = 0, sB = 0, best = 0, t = 32;
  for (let i = 0; i < 64; i++) {
    wB += h[i];
    if (!wB) continue;
    const wF = count - wB;
    if (!wF) break;
    sB += i * h[i];
    const v = wB * wF * (sB / wB - (sum - sB) / wF) ** 2;
    if (v > best) [best, t] = [v, i + 0.5];
  }
  return t;
}

/** On a busy photo the heat is its light: the lighter side of an Otsu split, less light that runs into the top or sides. */
function lightKey(Lf: Float32Array, pw: number, ph: number, K: Key) {
  const np = pw * ph, Lb = blur3(Lf, pw, ph, Math.max(1, Math.round(ph * 0.014))), h = new Float64Array(64);
  for (let k = 0; k < np; k++) {
    Lf[k] = Lb[k];
    h[Math.min(63, (Lb[k] * 64) | 0)]++;
  }
  const tl = otsu64(h, np) / 64, kc = K.cols, kr = K.rows, kn = kc * kr;
  // light that runs into the top or the sides (a sky, a window) is the scene's ground, not its heat, unless it holds the middle
  const on = new Uint8Array(kn), lab = new Int32Array(kn).fill(-1), comps: { mass: number; edge: number }[] = [], st: number[] = [];
  for (let i = 0; i < kn; i++) on[i] = oklabOfBytes(K.data[i * 4], K.data[i * 4 + 1], K.data[i * 4 + 2])[0] > tl ? 1 : 0;
  for (let i0 = 0; i0 < kn; i0++) {
    if (lab[i0] >= 0 || !on[i0]) continue;
    const id = comps.length, cp = { mass: 0, edge: 0 };
    comps.push(cp);
    lab[i0] = id;
    st.push(i0);
    while (st.length) {
      const i = st.pop()!, x = i % kc, y = (i / kc) | 0, ex = (x + 0.5) / kc - 0.5, ey = (y + 0.5) / kr - 0.5;
      cp.mass += Math.exp(-(ex * ex + ey * ey) / 0.03);
      if (y === 0 || x === 0 || x === kc - 1) cp.edge++;
      for (const j of [x > 0 ? i - 1 : -1, x < kc - 1 ? i + 1 : -1, y > 0 ? i - kc : -1, y < kr - 1 ? i + kc : -1]) {
        if (j >= 0 && lab[j] < 0 && on[j]) {
          lab[j] = id;
          st.push(j);
        }
      }
    }
  }
  let bm = 0;
  for (const c of comps) bm = Math.max(bm, c.edge ? 0 : c.mass);
  const kl = new Float32Array(kn);
  for (let i = 0; i < kn; i++) {
    const c = lab[i];
    kl[i] = c < 0 ? 1 : comps[c].edge > kc * 0.15 && comps[c].mass < Math.max(bm, 1) * 3 ? 0 : 1;
  }
  return { tl, keepL: blur(kl, kc, kr, 2) };
}

/** The heat source in the picture's box (pw × ph of toned RGBA bytes `pd`), as his steps 1–3. */
export function sourceOf(pd: Uint8Array, K: Key, L: Layout, mode: Mode, fill: Fill): Source {
  const { fw, fh, gs, pw, ph, px0, py0, Lr } = L, np = pw * ph, kc = K.cols, kr = K.rows, t = K.t;
  const cf = mode === "auto" ? smooth(0.3, 0.75, K.conf) : 1, Mc = K.M, keep = blur(Float32Array.from(Mc, (v) => smooth(0.2, 0.5, v)), kc, kr, 3); // ground specks out, a margin round the subject in
  // the distance to the ground model at full detail
  const Dp = new Float32Array(np), Lf = new Float32Array(np), sx = kc / pw, sy = kr / ph;
  for (let j = 0; j < ph; j++) {
    for (let i = 0; i < pw; i++) {
      const k = j * pw + i, c = oklabOfBytes(pd[k * 4], pd[k * 4 + 1], pd[k * 4 + 2]), cx = (i + 0.5) * sx, cy = (j + 0.5) * sy, gl = bilinear(K.G[0], kc, kr, cx, cy);
      Lf[k] = c[0];
      Dp[k] = mode === "dark" ? Math.max(0, gl - c[0]) * 1.2 : mode === "light" ? Math.max(0, c[0] - gl) * 1.2 : Math.hypot(c[0] - gl, c[1] * 1.7 - bilinear(K.G[1], kc, kr, cx, cy), c[2] * 1.7 - bilinear(K.G[2], kc, kr, cx, cy));
    }
  }
  const light = cf < 1 ? lightKey(Lf, pw, ph, K) : null, tl = light?.tl ?? 0.5;
  let top = t * 3;
  {
    const sub: number[] = [];
    for (let k = 0; k < np; k += 7) if (Dp[k] > t) sub.push(Dp[k]);
    sub.sort((p, q) => p - q);
    if (sub.length) top = Math.max(t * 1.5, sub[Math.floor(sub.length * 0.85)]);
  }
  const Mp = new Float32Array(np), fb = ph * 0.16, rc = ph * 0.3, M2 = light && fill === "dots" ? new Float32Array(np) : null;
  let tl2 = 0;
  if (M2) { // a second, darker level: drawn as a line only
    const v: number[] = [];
    for (let k = 0; k < np; k += 5) v.push(Lf[k]);
    v.sort((p, q) => p - q);
    tl2 = Math.min(tl - 0.08, v[(v.length * 0.4) | 0]);
  }
  const inset = (i: number, j: number) => { // the inset to a box with round corners, rc in from each side
    const qx = Math.max(0, rc - Math.min(i + 0.5, pw - i - 0.5)), qy = Math.max(0, rc - Math.min(j + 0.5, ph - j - 0.5));
    return rc - Math.hypot(qx, qy);
  };
  for (let j = 0; j < ph; j++) {
    for (let i = 0; i < pw; i++) {
      const k = j * pw + i, cx = (i + 0.5) * sx, cy = (j + 0.5) * sy, q = 1 - smooth(0, fb, inset(i, j)); // 1 at the box's edge
      const v = Dp[k] * (1 - 0.75 * q); // near the box's edge the subject needs more to count, so its outline turns away along its own forms
      const mk = Math.max(smooth(t * 0.6, t * 1.2, v) * smooth(0.04, 0.3, bilinear(keep, kc, kr, cx, cy)), smooth(0.7, 0.95, bilinear(Mc, kc, kr, cx, cy) * (1 - q))); // the coarse key fills the subject's own ground-coloured patches
      const kl = light ? smooth(0.3, 0.8, bilinear(light.keepL, kc, kr, cx, cy)) : 0;
      const ml = light ? smooth(tl - 0.035, tl + 0.035, Lf[k] - 0.3 * q) * kl : 0;
      Mp[k] = cf * mk + (1 - cf) * ml;
      if (M2) M2[k] = smooth(tl2 - 0.03, tl2 + 0.03, Lf[k] - 0.3 * q) * kl;
      Dp[k] = cf * clamp01((v - t * 0.6) / (top - t * 0.6)) + (1 - cf) * clamp01((Lf[k] - tl) / Math.max(0.1, 1 - tl)); // the subject's own tones, for Tone
    }
  }
  // the fill: an outline and a dot grid inside it with a gap between (Dots), the silhouette whole (Solid), or shaded by its tones (Tone)
  const u = Lr / gs, Fp = new Float32Array(np);
  {
    const Mb = blur3(Mp, pw, ph, Math.max(1, Math.round(0.004 * u))); // a clean, crisp edge: no ragged key
    for (let k = 0; k < np; k++) Mp[k] = smooth(0.3, 0.7, Mb[k]);
  }
  if (fill === "dots") {
    const lw = Math.max(1, 0.011 * u), gap = 0.03 * u, pitch = Math.max(3, 0.015 * u), rd = 0.39 * pitch;
    const B1 = blur3(Mp, pw, ph, Math.max(1, Math.round(lw))), B2 = blur3(Mp, pw, ph, Math.max(1, Math.round((lw + gap) / 2)));
    let R2: Float32Array | null = null;
    if (M2) { // a busy photo also gets its darker level's contour, like a contour map, so terraces and a camera body read
      const Mb2 = blur3(M2, pw, ph, Math.max(1, Math.round(0.004 * u)));
      for (let k = 0; k < np; k++) M2[k] = smooth(0.3, 0.7, Mb2[k]);
      const B3 = blur3(M2, pw, ph, Math.max(1, Math.round(lw)));
      R2 = new Float32Array(np);
      for (let k = 0; k < np; k++) R2[k] = M2[k] * (1 - smooth(0.78, 0.88, B3[k])) * (1 - cf) * (1 - Mp[k]);
    }
    for (let j = 0; j < ph; j++) {
      for (let i = 0; i < pw; i++) {
        const k = j * pw + i, fx = (i + px0 + 0.5) / pitch, fy = (j + py0 + 0.5) / pitch, dd = Math.hypot(fx - Math.round(fx), fy - Math.round(fy)) * pitch;
        const ring = Mp[k] * (1 - smooth(0.78, 0.88, B1[k])), dot = clamp01(rd + 0.5 - dd) * smooth(0.955, 0.98, B2[k]);
        Fp[k] = Math.max(ring, dot, R2 ? R2[k] : 0);
      }
    }
  } else for (let k = 0; k < np; k++) Fp[k] = fill === "tone" ? Mp[k] * (0.35 + 0.65 * Dp[k]) : Mp[k];
  // a subject cut by the picture's edge fades out there, over a wide band with round corners, so no straight cut shows
  const D = new Float32Array(np);
  for (let j = 0; j < ph; j++) for (let i = 0; i < pw; i++) D[j * pw + i] = Fp[j * pw + i] * smooth(0, fb * 0.4, inset(i, j));
  // Paper's own picture is line art, about 40% ink where it is drawn. A photo's subject is a solid silhouette, whose
  // glow would burn far out; the glow counts the subject's ink at that density.
  let kG = 1;
  if (fill !== "dots") {
    const r18 = Math.max(1, Math.round((0.018 * Lr) / gs)), m = 3 * r18 + 1; // the inner blur, on the box and as far round it as it reaches
    const x0 = Math.max(0, px0 - m), y0 = Math.max(0, py0 - m), x1 = Math.min(fw, px0 + pw + m), y1 = Math.min(fh, py0 + ph + m), ww = x1 - x0, wh = y1 - y0;
    const S0 = new Float32Array(ww * wh).fill(1);
    for (let j = 0; j < ph; j++) for (let i = 0; i < pw; i++) S0[(j + py0 - y0) * ww + i + px0 - x0] = 1 - D[j * pw + i];
    const B = blur3(S0, ww, wh, r18);
    let inkS = 0, inkN = 0;
    for (let i = 0; i < ww * wh; i++) {
      if (B[i] < 0.75) {
        inkS += 1 - S0[i];
        inkN++;
      }
    }
    if (inkN) kG = Math.max(0.35, Math.min(1, 0.42 / Math.max(0.05, inkS / inkN)));
  }
  // where the subject sits (weighted 3–97%)
  let tot = 0;
  const colS = new Float64Array(fw), rowS = new Float64Array(fh);
  for (let j = 0; j < ph; j++) {
    for (let i = 0; i < pw; i++) {
      const v = D[j * pw + i];
      colS[i + px0] += v;
      rowS[j + py0] += v;
      tot += v;
    }
  }
  const pct = (A: Float64Array, len: number, p: number, dflt: number) => {
    if (tot < 1) return dflt;
    let c = 0;
    for (let i = 0; i < len; i++) if ((c += A[i]) >= tot * p) return i;
    return len - 1;
  };
  const bx0 = pct(colS, fw, 0.03, px0), bx1 = Math.max(bx0 + 4, pct(colS, fw, 0.97, px0 + pw)), by0 = pct(rowS, fh, 0.03, py0), by1 = Math.max(by0 + 4, pct(rowS, fh, 0.97, py0 + ph));
  // the wide glow: 1 − kG·D averaged into cells of q × q and blurred far (Paper's 0.15 L)
  const q = Math.max(1, Math.round(fh / 220)), gw = Math.ceil(fw / q), gh = Math.ceil(fh / q), Gc = new Float32Array(gw * gh);
  for (let j = 0; j < gh; j++) for (let i = 0; i < gw; i++) Gc[j * gw + i] = Math.min(q, fh - j * q) * Math.min(q, fw - i * q);
  for (let j = 0; j < ph; j++) for (let i = 0; i < pw; i++) Gc[(((j + py0) / q) | 0) * gw + (((i + px0) / q) | 0)] -= kG * D[j * pw + i];
  for (let j = 0; j < gh; j++) for (let i = 0; i < gw; i++) Gc[j * gw + i] /= Math.min(q, fh - j * q) * Math.min(q, fw - i * q);
  const G = blur3(Gc, gw, gh, Math.max(1, Math.round((0.15 * Lr) / gs / q)));
  return { D, kG, bx0, bx1, by0, by1, G, gw, gh, q };
}

const FILL = `
uniform sampler2D u_d;
uniform ivec2 u_at;
void main() { // the white-ground picture Paper blurs: 1 − D, D only in the picture's box
  ivec2 p = ivec2(gl_FragCoord.xy) - u_at, s = textureSize(u_d, 0);
  float d = all(greaterThanEqual(p, ivec2(0))) && all(lessThan(p, s)) ? texelFetch(u_d, p, 0).r : 0.0;
  o_col = vec4(1.0 - d, 0.0, 0.0, 1.0);
}`;

const HEAT = `
uniform sampler2D u_s; // the shape: 1 − D, one box of 0.005 L
uniform sampler2D u_b; // the inner blur: 0.018 L, three boxes
uniform sampler2D u_g; // the glow: 0.15 L, on cells u_q wide
uniform float u_q;
uniform vec4 u_box; // where the subject sits: x0, x1, y0, y1
uniform float u_hp;
uniform float u_band;
uniform float u_kg;
uniform vec3 u_k; // inner, contour, outer gains
uniform int u_seed;
uniform vec3 u_bg;
uniform vec3 u_c1;
uniform vec3 u_c2;
uniform vec3 u_c3;
uniform vec3 u_c4;
void main() {
  ivec2 p = ivec2(gl_FragCoord.xy);
  float i = float(p.x), j = float(p.y), ih = 1.0 / (u_box.w - u_box.z), yHot = u_box.z + u_hp * (u_box.w - u_box.z);
  float v = (j - u_box.z) * ih, dy = (j - yHot) / u_band, M = 0.5 + smooth01(-1.0, 0.0, dy) * (1.0 - smooth01(0.0, 1.0, dy));
  float sh = texelFetch(u_s, p, 0).r, ins = 1.0 - sh, g = bilin(u_g, gl_FragCoord.xy / u_q).r, inner = 0.0;
  if (ins > 0.002) {
    float u = (i - u_box.x) / (u_box.y - u_box.x), e = sqrt(pow((u - 0.5) / 0.85, 2.0) + pow((v - u_hp) / (v < u_hp ? 0.6 : 0.45), 2.0));
    float hot = 1.0 - smooth01(0.1, 1.15, e), wsh = 0.28 + 0.92 * hot;
    float gt = max(0.0, 1.0 - (1.0 - g) / u_kg), i0 = 0.8 + 0.8 * gt * ins * u_kg, i2 = u_k.x * i0 * wsh + u_k.y * texelFetch(u_b, p, 0).r * ins;
    inner = pow(min(1.0, i2) * ins, 1.2);
  }
  float ob = sh * (1.0 - g), outer = ob > 0.0 ? u_k.z * pow(ob, 0.8) * M : 0.0;
  float h = min(inner + outer, 1.0) + (ghash(p.x, p.y, u_seed) - 0.5) * 0.008, X = h * 4.0;
  vec3 c;
  if (X <= 0.0) c = u_bg;
  else if (X < 1.0) c = mix(u_bg, u_c1, X); // the backdrop to the halo, fading in
  else { // then halo, glow, mid and core, a linear blend per step
    float f = min(2.999, X - 1.0), t = fract(f);
    c = f < 1.0 ? mix(u_c1, u_c2, t) : f < 2.0 ? mix(u_c2, u_c3, t) : mix(u_c3, u_c4, t);
  }
  o_col = vec4(roundEven(clamp(c, 0.0, 255.0)) / 255.0, 1.0);
}`;

const OUT = `
uniform sampler2D u_heat;
uniform vec2 u_full;
uniform bool u_same; // the grid is the full render's pixels
${FIELDS_GLSL}
vec3 heat(vec2 at) {
  vec2 g = vec2(textureSize(u_heat, 0));
  return u_same ? texelFetch(u_heat, ivec2(at), 0).rgb : clamp(fieldsAt(u_heat, (at + 0.5) * g / u_full).rgb, 0.0, 1.0);
}
${averagedMain("heat")}`;

const kept: Kept<Source> = new WeakMap();

/** The picture's box as his framePx gave it: Contrast, Light and Invert on its bytes. */
function tonedBytes(grid: Uint8Array, tone: { contrast: number; light: number; invert: boolean }): Uint8Array {
  if (tone.contrast === 1 && tone.light === 0 && !tone.invert) return grid;
  const lut = new Uint8Array(256), out = new Uint8Array(grid.length);
  for (let i = 0; i < 256; i++) {
    const v = Math.round(Math.max(0, Math.min(255, (i - 128) * tone.contrast + 128 + tone.light * 255)));
    lut[i] = tone.invert ? 255 - v : v;
  }
  for (let i = 0; i < grid.length; i += 4) {
    out[i] = lut[grid[i]];
    out[i + 1] = lut[grid[i + 1]];
    out[i + 2] = lut[grid[i + 2]];
    out[i + 3] = 255;
  }
  return out;
}

const heatglow: Effect = {
  shaders: [FILL, HEAT, OUT],
  render(gpu, input) {
    const { width: W, height: H } = input.full, { values, colours, tone } = input, size = num(values, "size");
    const mode = choice(values, "subject") as Mode, fill = choice(values, "fill") as Fill, L = layoutOf(W, H, size), { fw, fh, gs, pw, ph, px0, py0, Lr } = L;
    const grid = readGrid(gpu, input.source, pw, ph);
    const src = keptFor(kept, grid, `${fw}x${fh}|${tone.contrast}|${tone.light}|${tone.invert}|${mode}|${fill}`, () => sourceOf(tonedBytes(grid, tone), subjectKey(gpu, input.source, pw, ph), L, mode, fill));
    const d = gpu.upload(pw, ph, "r32f", src.D), s0 = gpu.target(fw, fh, gpu.floatOne);
    gpu.draw(FILL, s0, { u_d: d, u_at: [px0, py0] });
    const S = boxBlur(gpu, s0, Math.max(1, Math.round((0.005 * Lr) / gs)), 1), B = boxBlur(gpu, s0, Math.max(1, Math.round((0.018 * Lr) / gs)), 3);
    const G = gpu.upload(src.gw, src.gh, "r32f", src.G), c2 = colours.ink2, c4 = colours.ink3, m3 = c2.map((v, i) => (v + c4[i]) / 2), gm = (m3[0] + m3[1] + m3[2]) / 3;
    const heat = gpu.target(fw, fh);
    gpu.draw(HEAT, heat, {
      u_s: S,
      u_b: B,
      u_g: G,
      u_q: src.q,
      u_box: [src.bx0, src.bx1, src.by0, src.by1],
      u_hp: num(values, "hot"),
      u_band: (0.6 * Lr) / gs,
      u_kg: src.kG,
      u_k: [2 * num(values, "inner"), 2 * num(values, "contour") * Math.sqrt(src.kG), 0.9 * 5 * num(values, "outer") ** 2],
      u_seed: input.seed,
      u_bg: colours.paper,
      u_c1: colours.ink,
      u_c2: c2,
      u_c3: m3.map((v) => Math.max(0, Math.min(255, v + (v - gm) * 0.15))),
      u_c4: c4,
    });
    gpu.release(d, s0, S, B, G);
    if (input.size.width === fw && input.size.height === fh) return heat;
    const out = gpu.target(input.size.width, input.size.height);
    gpu.draw(OUT, out, { u_heat: heat, u_full: [W, H], u_same: fw === W && fh === H });
    gpu.release(heat);
    return out;
  },
};

export default heatglow;
