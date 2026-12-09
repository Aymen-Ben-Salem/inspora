import { lightMarks, lum } from "../engine/colour";
import { type Effect, num } from "../engine/effect";
import { bilinear, blur, clamp01, smooth, toned } from "../engine/grid";
import { averagedMain } from "../engine/helpers/averaged";
import { fieldOf, readGrid } from "../engine/helpers/read";

// Gooey halftone: halftone dots on a hexagonal screen that run together into soft, inky blobs. Each pixel takes a
// smooth minimum of its distance to the nearest dots (a polynomial one, so neighbours join with a neck), its edge
// roughened and its ink mottled. Ported from his `drawGooeyFix` as his Nov 29 fix left it (effects.js at dd71277):
// a subject on a plain ground always holds at least a light screen of dots, and the shadows open a touch.

const GAMMA = 1.3;

/**
 * The subject on a plain ground, 0..1 a cell, and how plain that ground is (k), or null when the frame's edge ring is
 * busy or dark (a photo, not a product shot). The ground is modelled from the ring on the raw colour (a Coons patch of
 * its four sides, so a gradient stays ground) and the subject is the colour's distance from it.
 */
export function plainGround(grid: ArrayLike<number>, cols: number, rows: number): { k: number; subject: Float32Array } | null {
  const n = cols * rows, ring = Math.max(1, Math.round(Math.min(cols, rows) * 0.06));
  const C = [0, 1, 2].map((ch) => Float32Array.from({ length: n }, (_, i) => grid[i * 4 + ch] / 255));
  const Bc = C.map((g) => blur(g, cols, rows, Math.max(1, ring >> 1)));
  const side = [0, 1, 2, 3].map(() => ({ texture: 0, light: 0, count: 0 }));
  let mean = 0, count = 0;
  for (let y = 0; y < rows; y++)
    for (let x = 0; x < cols; x++) {
      const t = y < ring ? 0 : y >= rows - ring ? 1 : x < ring ? 2 : x >= cols - ring ? 3 : -1;
      if (t < 0) continue;
      const i = y * cols + x, L = 0.2126 * C[0][i] + 0.7152 * C[1][i] + 0.0722 * C[2][i], Lb = 0.2126 * Bc[0][i] + 0.7152 * Bc[1][i] + 0.0722 * Bc[2][i];
      side[t].texture += Math.abs(L - Lb);
      side[t].light += Lb;
      side[t].count++;
      mean += Lb;
      count++;
    }
  mean /= count;
  // one busy side (grass under a horse) makes it a photo
  const busiest = Math.max(...side.map((s) => s.texture / s.count)), darkest = Math.min(...side.map((s) => s.light / s.count));
  const k = clamp01((Math.min(mean, darkest + 0.1) - 0.35) / 0.1) * clamp01((0.026 - busiest) / 0.01);
  if (!(k > 0)) return null;
  const D = new Float32Array(n);
  Bc.forEach((B, ch) => {
    const top = new Float32Array(cols), bot = new Float32Array(cols), lef = new Float32Array(rows), rig = new Float32Array(rows);
    for (let x = 0; x < cols; x++) {
      let a = 0, c = 0;
      for (let y = 0; y < ring; y++) {
        a += B[y * cols + x];
        c += B[(rows - 1 - y) * cols + x];
      }
      top[x] = a / ring;
      bot[x] = c / ring;
    }
    for (let y = 0; y < rows; y++) {
      let a = 0, c = 0;
      for (let x = 0; x < ring; x++) {
        a += B[y * cols + x];
        c += B[y * cols + cols - 1 - x];
      }
      lef[y] = a / ring;
      rig[y] = c / ring;
    }
    const c00 = top[0], c10 = top[cols - 1], c01 = bot[0], c11 = bot[cols - 1], own = C[ch];
    for (let y = 0; y < rows; y++) {
      const v = y / Math.max(1, rows - 1);
      for (let x = 0; x < cols; x++) {
        const u = x / Math.max(1, cols - 1), i = y * cols + x;
        const g = (1 - v) * top[x] + v * bot[x] + (1 - u) * lef[y] + u * rig[y] - ((1 - u) * (1 - v) * c00 + u * (1 - v) * c10 + (1 - u) * v * c01 + u * v * c11);
        D[i] += (own[i] - g) ** 2;
      }
    }
  });
  for (let i = 0; i < n; i++) D[i] = Math.sqrt(D[i]);
  const Ds = blur(D, cols, rows, 1);
  return { k, subject: Ds.map((d) => smooth(0.06, 0.16, d)) };
}

/** How much ink each cell needs: the toned light, the shadows opened by a gentle gamma, a subject on a plain ground kept in dots. */
export function gooeyCover(field: Float32Array, grid: ArrayLike<number>, cols: number, rows: number, contrast: number, light: number, marksLight: boolean): Float32Array {
  const T = toned(field, contrast, light), G = plainGround(grid, cols, rows), cov = new Float32Array(T.length);
  for (let i = 0; i < T.length; i++) {
    let c = (marksLight ? T[i] : 1 - T[i]) ** GAMMA;
    if (G) {
      // a plain ground prints a shade lighter; the subject is never lighter than a light screen
      const mm = G.subject[i] * G.k;
      c = marksLight ? c * (1 - G.k * 0.8) + mm * (0.3 + 0.6 * c) : Math.max(c * (1 - 0.4 * (G.k - mm)), mm * (0.42 + 0.55 * c));
    }
    cov[i] = c;
  }
  return cov;
}

const GOOEY = `
uniform sampler2D u_dots; // the screen's dots: radius (negative: none) and how far they melt together
uniform sampler2D u_grid; // the picture's colours on the grid, for Original
uniform sampler2D u_noise;
uniform vec2 u_full;
uniform float u_pitch;
uniform float u_rowPitch;
uniform float u_rough;
uniform float u_aa;
uniform float u_mottle;
uniform bool u_original;
uniform bool u_darkPaper;
uniform vec3 u_ink;
uniform vec3 u_paper;
vec3 shade(vec2 at) {
  vec2 P = at + 0.5;
  ivec2 n = textureSize(u_dots, 0);
  // dot (i, j) sits at ((i - 1 + odd row / 2) pitch, (j - 1) row pitch): the 3 x 3 round the pixel
  int jn = int(floor(P.y / u_rowPitch + 0.5)) + 1;
  float f = 1e9;
  for (int j = jn - 1; j <= jn + 1; j++) {
    if (j < 0 || j >= n.y) continue;
    float od = float(j & 1) * 0.5, dy = P.y - float(j - 1) * u_rowPitch;
    int i0 = int(floor(P.x / u_pitch - od + 0.5)) + 1;
    for (int i = i0 - 1; i <= i0 + 1; i++) {
      if (i < 0 || i >= n.x) continue;
      vec2 rk = texelFetch(u_dots, ivec2(i, j), 0).rg;
      if (rk.x < 0.0) continue;
      float dx = P.x - (float(i - 1) + od) * u_pitch, v = sqrt(dx * dx + dy * dy) - rk.x, h = rk.y - abs(f - v);
      f = min(f, v) - (h > 0.0 ? h * h * 0.25 / rk.y : 0.0); // polynomial smooth minimum: blobs join with a neck
    }
  }
  float nq = 900.0 / u_full.y;
  if (u_rough > 0.0 && f < 4.0 * u_aa + u_rough)
    f += (vnoise(u_noise, P * nq) - 0.5) * u_rough + (vnoise(u_noise, vec2(P.x * nq * 2.7 + 40.0, P.y * nq * 2.7)) - 0.5) * u_rough * 0.7;
  float a = f >= u_aa * 0.5 ? 0.0 : clamp(0.5 - f / u_aa, 0.0, 1.0);
  if (a > 0.0 && u_mottle > 0.0) a *= 1.0 - u_mottle * vnoise(u_noise, vec2(P.x * nq * 1.9 + 7.0, P.y * nq * 1.9 + 3.0)); // the ink is mottled, not flat
  vec3 ink = u_ink * 255.0, paper = u_paper * 255.0;
  if (u_original && a > 0.0) { // the picture's colour, deeper on light paper, brighter and richer on dark
    vec3 c = bilin(u_grid, P * vec2(textureSize(u_grid, 0)) / u_full).rgb * 255.0;
    if (u_darkPaper) {
      float m = (c.r + c.g + c.b) / 3.0;
      c = (m + (c - m) * 1.35) * 1.12 + 10.0;
    } else c *= 0.82;
    ink = c;
  }
  return clamp(paper + (ink - paper) * a, 0.0, 255.0) / 255.0;
}
${averagedMain("shade")}`;

const gooey: Effect = {
  shaders: [GOOEY],
  render(gpu, input) {
    const { width: W, height: H } = input.full, { values, colours, tone } = input;
    const goo = num(values, "goo"), size = num(values, "size"), rough = num(values, "rough");
    const p = H / num(values, "detail"), rh = p * 0.8660254, nr = Math.ceil(H / rh) + 3, nc = Math.ceil(W / p) + 3;
    const cols = Math.max(8, Math.round(W / p)), rows = Math.max(8, Math.round(H / rh)), sx = W / cols, sy = H / rows;
    const grid = readGrid(gpu, input.source, cols, rows);
    const cov = gooeyCover(fieldOf(grid, cols, rows), grid, cols, rows, tone.contrast, tone.light, lightMarks(colours, tone.invert));
    const A = (p * rh) / Math.PI, dots = new Float32Array(nr * nc * 4);
    for (let j = 0; j < nr; j++)
      for (let i = 0; i < nc; i++) {
        const c = bilinear(cov, cols, rows, ((i - 1 + (j & 1) * 0.5) * p) / sx, ((j - 1) * rh) / sy), m = smooth(0.3, 0.9, c), q = (j * nc + i) * 4;
        dots[q] = c < 0.012 ? -1 : Math.sqrt(c * A) * size * (1 - 0.1 * goo * m);
        dots[q + 1] = 0.01 + goo * p * 0.75 * m;
      }
    const dotsTex = gpu.upload(nc, nr, "rgba32f", dots), gridTex = colours.original ? gpu.upload(cols, rows, "rgba8", grid) : null;
    const out = gpu.target(input.size.width, input.size.height);
    gpu.draw(GOOEY, out, {
      u_dots: dotsTex,
      u_grid: gridTex ?? dotsTex,
      u_noise: gpu.noise,
      u_full: [W, H],
      u_pitch: p,
      u_rowPitch: rh,
      u_rough: rough * p * 0.22,
      u_aa: Math.max(0.75, H / 1400),
      u_mottle: rough * 0.22,
      u_original: colours.original,
      u_darkPaper: lum(colours.paper) < 0.4,
      u_ink: colours.ink.map((v) => v / 255),
      u_paper: colours.paper.map((v) => v / 255),
    });
    gpu.release(dotsTex, gridTex);
    return out;
  },
};

export default gooey;
