import { lum, type Rgb } from "../engine/colour";
import { type Effect, num } from "../engine/effect";
import { steadyTone } from "../engine/grid";
import { averagedMain } from "../engine/helpers/averaged";
import { type Kept, keptFor } from "../engine/helpers/kept";
import { ownColours, quantiseApart } from "../engine/helpers/material";
import { labGap, type Quantised, quantise } from "../engine/helpers/quantise";
import { readGrid } from "../engine/helpers/read";

// Cross-stitch: the picture stitched on Aida cloth, a cross in every cell of Detail rows, in Threads matched to it (or
// to a chosen palette). Ported from his `drawStitch` as his Nov 29 fix left it (effects.js at dd71277): threads from
// the picture's own colours with the subject quantised apart from a plain ground; the cloth under a stitched cell
// dyed toward its thread, so a dense piece reads dark where the picture is dark; small bare patches inside the picture
// given their nearest thread and lone cells their neighbours' thread. Bare cloth stays only on a wide area of the
// cloth's colour, an unstitched backdrop. Drawn per pixel: the cloth, its holes and its weave, then the crosses of the
// pixel's cell and of the cells round it whose legs reach it, as his canvas laid them: all the under legs, then all
// the over legs, a thread at a time, each with a soft shadow (over legs), a dark edge, a body and a dashed glint. A
// leg's ends are jittered a little from the seed (his jitter came from a running random sequence; this one is per cell).

/** The most colours: the Threads slider's top, the cloth, and what the plain ground's split can add. */
const MOST = 40;

const CLOTH = `
uniform sampler2D u_lab; // each cell's thread, its index in u_cols (r8); 0 is the bare cloth
uniform vec3 u_cols[${MOST}]; // 0..1
uniform vec3 u_paper;
uniform vec2 u_full;
uniform vec2 u_cell; // a cell's width and height, full pixels
uniform float u_cs; // a cell's smaller side
uniform bool u_dark; // dark cloth: its weave shows light
uniform int u_seed;
int threadAt(ivec2 g) {
  ivec2 n = textureSize(u_lab, 0);
  return g.x < 0 || g.y < 0 || g.x >= n.x || g.y >= n.y ? 0 : int(texelFetch(u_lab, g, 0).r * 255.0 + 0.5);
}
// how much of the pixel at p a round-capped stroke from a to b, w wide, covers (as the engine's stroke marks)
float stroke(vec2 p, vec2 a, vec2 b, float w) {
  vec2 ab = b - a, pa = p - a;
  float d = length(pa - ab * clamp(dot(pa, ab) / max(dot(ab, ab), 1e-9), 0.0, 1.0));
  return clamp(max(w * 0.5, 0.5) + 0.5 - d, 0.0, 1.0) * min(1.0, w);
}
// the same stroke dashed, on for u_cs * 0.11 and off for u_cs * 0.09 from a, each dash round-capped
float dashed(vec2 p, vec2 a, vec2 b, float w) {
  float len = length(b - a), on = u_cs * 0.11, period = u_cs * 0.2;
  vec2 u = (b - a) / max(len, 1e-6);
  float m = floor(clamp(dot(p - a, u), 0.0, len) / period) * period, c = stroke(p, a + u * m, a + u * min(len, m + on), w);
  return m + period < len ? max(c, stroke(p, a + u * (m + period), a + u * min(len, m + period + on), w)) : c;
}
// cell g's under leg (top 0, top left to bottom right) or over leg (top 1, top right to bottom left)
void legOf(ivec2 g, int top, out vec2 a, out vec2 b) {
  vec2 lo = vec2(g) * u_cell + u_cs * 0.15, hi = vec2(g + 1) * u_cell - u_cs * 0.15;
  int k = (u_seed * 2 + top) * 4;
  vec4 r = (vec4(ghash(g.x, g.y, k), ghash(g.x, g.y, k + 1), ghash(g.x, g.y, k + 2), ghash(g.x, g.y, k + 3)) - 0.5) * u_cs * 0.05;
  a = (top == 0 ? lo : vec2(hi.x, lo.y)) + r.xy;
  b = (top == 0 ? hi : vec2(lo.x, hi.y)) + r.zw;
}
vec3 cloth(vec2 at) {
  vec2 p = at + 0.5;
  ivec2 g0 = min(ivec2(p / u_cell), textureSize(u_lab, 0) - 1);
  int t0 = threadAt(g0);
  vec3 col = t0 == 0 ? u_paper : mix(u_paper, u_cols[t0] * 0.7, 0.55); // a stitched cell's cloth dyed toward its thread
  float hole = clamp(u_cs * 0.09 + 0.5 - length(p - round(p / u_cell) * u_cell), 0.0, 1.0); // the weave's holes
  col *= 1.0 - 0.28 * hole;
  vec2 d = abs(p - round(p / u_cell) * u_cell);
  float w = u_cs * 0.05, weave = clamp(w * 0.5 + 0.5 - min(d.x, d.y), 0.0, 1.0) * min(1.0, w); // its threads between holes
  col = u_dark ? mix(col, vec3(1.0), 0.12 * weave) : col * (1.0 - 0.07 * weave);
  // the neighbours whose legs reach this pixel: a leg's shadow and edge reach a fifth of a cell past its own
  vec2 f = p / u_cell - vec2(g0), reach = u_cs * 0.2 / u_cell;
  ivec2 from = ivec2(f.x < reach.x ? -1 : 0, f.y < reach.y ? -1 : 0), to = ivec2(f.x > 1.0 - reach.x ? 1 : 0, f.y > 1.0 - reach.y ? 1 : 0);
  float tw = u_cs * 0.38, k2 = 0.70710678;
  vec2 drop = vec2(0.035, 0.06) * u_cs;
  for (int top = 0; top < 2; top++) {
    vec2 toward = vec2(top == 1 ? -k2 : k2, -k2) * tw * 0.16; // the glint sits on the side toward the light, top left
    int last = 0;
    for (int step = 0; step < 9; step++) {
      int t = 1000; // the next thread up among the cells here: threads are laid in order
      for (int j = from.y; j <= to.y; j++) for (int i = from.x; i <= to.x; i++) {
        int q = threadAt(g0 + ivec2(i, j));
        if (q > last && q < t) t = q;
      }
      if (t == 1000) break;
      last = t;
      float sh = 0.0, ed = 0.0, bo = 0.0, gl = 0.0;
      for (int j = from.y; j <= to.y; j++) for (int i = from.x; i <= to.x; i++) {
        ivec2 g = g0 + ivec2(i, j);
        if (threadAt(g) != t) continue;
        vec2 a, b;
        legOf(g, top, a, b);
        if (top == 1) sh = max(sh, stroke(p, a + drop, b + drop, tw * 1.1));
        ed = max(ed, stroke(p, a, b, tw));
        bo = max(bo, stroke(p, a, b, tw * 0.72));
        gl = max(gl, dashed(p, a + toward, b + toward, tw * 0.2));
      }
      vec3 c = u_cols[t];
      float lift = dot(c, vec3(0.2126, 0.7152, 0.0722)) > 0.8 ? 0.6 : 0.32;
      col = mix(col, c * 0.3, 0.4 * sh);
      col = mix(col, c * 0.62, ed);
      col = mix(col, top == 1 ? c : c * 0.88, bo); // the under leg sits a shade deeper
      col = mix(col, mix(c, vec3(1.0), lift), 0.7 * gl);
    }
  }
  return col;
}
${averagedMain("cloth")}`;

type Threads = { readonly lab: Uint8Array; readonly cols: Rgb[] };
const threads: Kept<Threads> = new WeakMap();

/**
 * Each cell's thread (0: bare cloth): the picture's own colours quantised with the cloth held as the first colour,
 * the subject apart from a plain ground (or to the `given` palette's colours that differ from the cloth). A bare patch
 * smaller than 3% of the picture takes its nearest thread; a cell with no neighbour of its own thread takes the one
 * most of its eight neighbours use.
 */
export function threadsOf(grid: Uint8Array, cols: number, rows: number, tone: { contrast: number; light: number; invert: boolean }, count: number, paper: Rgb, palette: readonly Rgb[]): Threads {
  const n = cols * rows, P = ownColours(grid, cols, rows, tone), given = palette.filter((c) => labGap(c, paper) > 0.03);
  const Q: Quantised = given.length ? quantise(P, count + 1, [paper], given) : quantiseApart(P, cols, rows, count + 1, [paper]);
  const L0 = Q.lab, seen = new Uint8Array(n), stack = new Int32Array(n), least = Math.max(8, n * 0.03);
  for (let k0 = 0; k0 < n; k0++) {
    if (seen[k0] || L0[k0]) continue;
    let h = 0, t = 0;
    stack[t++] = k0;
    seen[k0] = 1;
    while (h < t) {
      const k = stack[h++], i = k % cols, j = (k / cols) | 0;
      for (const m of [i > 0 ? k - 1 : -1, i < cols - 1 ? k + 1 : -1, j > 0 ? k - cols : -1, j < rows - 1 ? k + cols : -1])
        if (m >= 0 && !seen[m] && !L0[m]) {
          seen[m] = 1;
          stack[t++] = m;
        }
    }
    if (t >= least) continue;
    for (let q = 0; q < t; q++) {
      const k = stack[q];
      let bj = 1, bd = 1e9;
      for (let c = 1; c < Q.cols.length; c++) {
        const C = Q.cols[c], d = (C[0] - P[k * 3]) ** 2 + (C[1] - P[k * 3 + 1]) ** 2 + (C[2] - P[k * 3 + 2]) ** 2;
        if (d < bd) {
          bd = d;
          bj = c;
        }
      }
      L0[k] = bj;
    }
  }
  const lab = L0.slice(), cnt = new Uint16Array(Q.cols.length);
  for (let j = 0; j < rows; j++)
    for (let i = 0; i < cols; i++) {
      const k = j * cols + i, t = L0[k];
      let same = 0;
      cnt.fill(0);
      for (let dj = -1; dj <= 1; dj++)
        for (let di = -1; di <= 1; di++) {
          const a = i + di, b = j + dj;
          if ((!di && !dj) || a < 0 || b < 0 || a >= cols || b >= rows) continue;
          const u = L0[b * cols + a];
          cnt[u]++;
          if (u === t) same++;
        }
      if (same) continue;
      let bt = t, bc = 0;
      for (let q = 0; q < cnt.length; q++)
        if (cnt[q] > bc) {
          bc = cnt[q];
          bt = q;
        }
      lab[k] = bt;
    }
  return { lab, cols: Q.cols };
}

const stitch: Effect = {
  shaders: [CLOTH],
  render(gpu, input) {
    const { width: W, height: H } = input.full, { values, colours } = input, tone = steadyTone(input.tone), paper = colours.paper, palette = colours.palette;
    const rows = Math.max(4, Math.round(num(values, "detail"))), cols = Math.max(4, Math.round((rows * W) / H)), count = Math.round(num(values, "colours"));
    const grid = readGrid(gpu, input.source, cols, rows);
    const key = `${tone.contrast}|${tone.light}|${tone.invert}|${count}|${paper.join()}|${palette.map((c) => c.join()).join(";")}`;
    const T = keptFor(threads, grid, key, () => threadsOf(grid, cols, rows, tone, count, paper, palette));
    const cw = W / cols, ch = H / rows, lab = gpu.uploadKept(cols, rows, "r8", T.lab), cols3 = new Float32Array(MOST * 3);
    T.cols.forEach((c, q) => cols3.set([c[0] / 255, c[1] / 255, c[2] / 255], q * 3));
    const out = gpu.target(input.size.width, input.size.height);
    gpu.draw(CLOTH, out, { u_lab: lab, u_cols: cols3, u_paper: [paper[0] / 255, paper[1] / 255, paper[2] / 255], u_full: [W, H], u_cell: [cw, ch], u_cs: Math.min(cw, ch), u_dark: lum(paper) < 0.4, u_seed: input.seed });
    gpu.release(lab);
    return out;
  },
};

export default stitch;
