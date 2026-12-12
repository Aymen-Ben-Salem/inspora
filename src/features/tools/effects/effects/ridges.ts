import type { Effect, EffectInput } from "../engine/effect";
import { num } from "../engine/effect";
import type { Gpu } from "../engine/gpu/gpu";
import { blur, clamp01, steadyTone, toned } from "../engine/grid";
import { blurX } from "../engine/helpers/fields";
import { groundModel } from "../engine/helpers/ground";
import { type Kept, keptFor } from "../engine/helpers/kept";
import { fieldOf, readGrid } from "../engine/helpers/read";
import { mulberry32 } from "../engine/random";

// Ridges: even lines of one weight, each lifted by the light under it, drawn from the back line to the front, each
// filled below with the paper so it hides what is behind it: a relief plot. Ported from his final `drawRidges` (the
// Nov 29 fix, effects.js at dd71277): the height is the tone seen against its ground (on a plain ground the subject
// lifts and the ground lies flat), stretched between its 5th and 99th percentiles, plus local contrast so a form in a
// dark or busy picture still rises; a power curve keeps the darks flat; Pulse adds a fine jitter where the picture has
// texture; each line dims in runs where the picture is dark, so the forms read before the relief.
//
// His canvas stroked and filled the lines one after another. Here the CPU lays out every line's heights and one GPU
// pass draws them: each pixel paints, back to front, only the dozen or so lines that can reach it (a line's fill
// and its stroke), so the cost doesn't grow with Lines.

/** The lines' layout: every line's height at each column (full render's pixels) and its stroke's opacity from there to the next. */
type Layout = { readonly cols: number; readonly rows: number; readonly data: Float32Array; readonly step: number; readonly sp: number; readonly hm: number; readonly reach: number; readonly lw: number };

type Look = { detail: number; height: number; size: number; pulse: number; contrast: number; light: number; invert: boolean; seed: number; W: number; H: number };

/** Ridges' grid: columns about a 360th of the height apart (at least a pixel and a half), a row a line. */
const gridOf = (W: number, H: number, detail: number) => ({ cols: Math.max(16, Math.round(W / Math.max(1.5, H / 360))), n: Math.max(8, Math.round(detail)) });

function layOut(grid: Uint8Array, look: Look): Layout {
  const { W, H } = look, { cols, n } = gridOf(W, H, look.detail), r = mulberry32(look.seed * 71 + 3), lw = Math.max(0.7, (look.size * H) / 600);
  const sp = H / n, hm = look.height * sp * 6, extra = Math.ceil((hm * 0.5) / sp) + 1, rows = n + extra, N = cols * n;
  const T0 = toned(fieldOf(grid, cols, n), look.contrast, look.light);
  let G = T0, lift = false;
  if (!look.invert) {
    const { k, distance } = groundModel(T0, cols, n); // the tone against its ground: on a plain ground the subject lifts, the ground lies flat
    if (distance && k > 0) {
      G = new Float32Array(N);
      for (let i = 0; i < N; i++) G[i] = T0[i] + (distance[i] - T0[i]) * k;
      lift = true;
    }
  }
  const Gs = blur(G, cols, n, Math.max(1, Math.round(cols / 220)));
  // the height field: the tone against its ground, stretched between percentiles, plus what stands above a wide blur of it
  const sorted = Float32Array.from(G).sort(), p5 = sorted[Math.floor(N * 0.05)], p99 = sorted[Math.floor(N * 0.99)], span = Math.max(0.15, p99 - p5);
  const wide = Math.max(2, Math.round(cols / 24)), B = blur(blur(Gs, cols, n, wide), cols, n, wide), F = new Float32Array(N), Lv = new Float32Array(N);
  for (let i = 0; i < N; i++) {
    const a = clamp01((G[i] - p5) / span), l = clamp01((Gs[i] - B[i]) * 2.2);
    F[i] = clamp01(lift ? 0.6 * a + 0.28 * T0[i] + 0.45 * l : 0.66 * a + 0.6 * l);
    Lv[i] = clamp01(0.25 + 0.75 * Math.max(a, l));
  }
  const T = blurX(F, cols, n, 1), Tb = blurX(T, cols, n, Math.max(2, Math.round(cols / 60))); // Tb: the jitter only where the picture has texture, a clear sky stays calm
  const data = new Float32Array(cols * rows * 4);
  for (let j = 0; j < rows; j++) { // from the back (the top) to the front
    const row = Math.min(n - 1, j) * cols, base = (j + 0.5) * sp + hm * 0.42;
    const k = 2 + Math.ceil(cols / 2 / 3), p = Float32Array.from({ length: k + 1 }, () => r() * 2 - 1); // the jitter: a smooth wobble through k random knots
    for (let i = 0; i < cols; i++) {
      const q = (i / (cols - 1)) * (k - 1), qi = q | 0, u = q - qi, J = p[qi] + (p[qi + 1] - p[qi]) * u * u * (3 - 2 * u);
      const L = T[row + i], v = clamp01((L - 0.18) / 0.82) ** 1.4; // the darks stay flat
      data[(j * cols + i) * 4] = base - hm * v - look.pulse * sp * 1.6 * v * v * (0.2 + 0.8 * clamp01(Math.abs(L - Tb[row + i]) * 6)) * J;
      data[(j * cols + i) * 4 + 1] = 0.45 + 0.55 * (Math.round(Lv[row + i] * 6) / 6); // dimmer in the darks, in seven steps
    }
  }
  return { cols, rows, data, step: W / (cols - 1), sp, hm, reach: look.pulse * sp * 1.6, lw };
}

const kept: Kept<Layout> = new WeakMap();

function layout(gpu: Gpu, input: Pick<EffectInput, "source" | "full" | "tone" | "values" | "seed">): Layout {
  const { width: W, height: H } = input.full, { values } = input, tone = steadyTone(input.tone), detail = num(values, "detail"), { cols, n } = gridOf(W, H, detail), grid = readGrid(gpu, input.source, cols, n);
  const look: Look = { detail, height: num(values, "height"), size: num(values, "size"), pulse: num(values, "pulse"), contrast: tone.contrast, light: tone.light, invert: tone.invert, seed: input.seed, W, H };
  return keptFor(kept, grid, JSON.stringify(look), () => layOut(grid, look));
}

// Each pixel, in the full render's pixels P: the lines from the last one whose fill surely covers it (a line lies
// between its base less the height and Pulse's reach, and its base plus that reach) to the first that can't reach it,
// back to front: the fill below the line (paper, its edge half a pixel soft), then the stroke, round-capped, as the
// nearest of the segments within reach. A stroke under a pixel wide is a fainter pixel-wide one.
const RIDGES = `
uniform sampler2D u_rows;
uniform vec2 u_full;
uniform float u_step;
uniform float u_sp;
uniform float u_hm;
uniform float u_reach;
uniform float u_lw;
uniform vec3 u_ink;
uniform vec3 u_paper;
float segment(vec2 p, vec2 a, vec2 b) {
  vec2 ab = b - a, ap = p - a;
  return length(ap - ab * clamp(dot(ap, ab) / max(dot(ab, ab), 1e-6), 0.0, 1.0));
}
void main() {
  vec2 k = u_full / u_size, P = gl_FragCoord.xy * k;
  ivec2 dim = textureSize(u_rows, 0);
  float px = max(k.x, k.y), w = u_lw / px, faint = min(1.0, w);
  w = max(1.0, w);
  float r = (w * 0.5 + 1.0) * px; // how far from a segment a pixel can take its ink, in the full render's pixels
  int jlo = max(0, int(floor((P.y - u_lw - u_reach - u_hm * 0.42) / u_sp - 0.5)));
  int jhi = min(dim.y - 1, int(ceil((P.y + u_hm * 0.58 + u_reach + u_lw) / u_sp - 0.5)));
  float fi = P.x / u_step;
  int i0 = int(floor(fi)), ilo = max(0, int(floor((P.x - r) / u_step)) - 1), ihi = min(dim.x - 2, int(floor((P.x + r) / u_step)));
  int ia = clamp(i0, 0, dim.x - 1), ib = clamp(i0 + 1, 0, dim.x - 1);
  float u = clamp(fi - float(i0), 0.0, 1.0);
  vec3 col = u_paper;
  for (int q = 0; q < 32; q++) {
    int j = jlo + q;
    if (j > jhi) break;
    float y = mix(texelFetch(u_rows, ivec2(ia, j), 0).r, texelFetch(u_rows, ivec2(ib, j), 0).r, u);
    col = mix(col, u_paper, clamp((P.y - y) / k.y + 0.5, 0.0, 1.0));
    float ink = 0.0;
    vec2 a = vec2(float(ilo) * u_step, texelFetch(u_rows, ivec2(ilo, j), 0).r);
    for (int s = 0; s < 8; s++) {
      int i = ilo + s;
      if (i > ihi) break;
      vec4 at = texelFetch(u_rows, ivec2(i, j), 0);
      vec2 b = vec2(float(i + 1) * u_step, texelFetch(u_rows, ivec2(i + 1, j), 0).r);
      ink = max(ink, at.g * clamp(w * 0.5 + 0.5 - segment(P, a, b) / px, 0.0, 1.0));
      a = b;
    }
    col = mix(col, u_ink, ink * faint);
  }
  o_col = vec4(col, 1.0);
}`;

const ridges: Effect = {
  shaders: [RIDGES],
  render(gpu, input) {
    const { size, full, colours } = input, plan = layout(gpu, input), rows = gpu.uploadKept(plan.cols, plan.rows, "rgba32f", plan.data), out = gpu.target(size.width, size.height);
    gpu.draw(RIDGES, out, {
      u_rows: rows, u_full: [full.width, full.height], u_step: plan.step, u_sp: plan.sp, u_hm: plan.hm, u_reach: plan.reach, u_lw: plan.lw,
      u_ink: colours.ink.map((v) => v / 255), u_paper: colours.paper.map((v) => v / 255),
    });
    gpu.release(rows);
    return out;
  },
};

export default ridges;
