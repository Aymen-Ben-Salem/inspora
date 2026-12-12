import { type Effect, num } from "../engine/effect";
import type { Surface } from "../engine/gpu/gpu";
import { boxBlur } from "../engine/gpu/passes";
import { blur, steadyTone, toned } from "../engine/grid";
import { groundModel } from "../engine/helpers/ground";
import { type Kept, keptFor } from "../engine/helpers/kept";
import { fieldOf, readGrid } from "../engine/helpers/read";

// Photocopy: a copy of a copy. Each copy sharpens a little, cuts at a toner level that wanders across the page, and
// softens; then the drum's streaks, toner specks and dropouts, and the lid left open: a band of solid toner round the
// edge with a ragged inner side and a trail of specks. On a plain ground a copier darkens what it copies at its edges,
// so a light subject on a light ground keeps a fine toner outline. Ported from his `drawCopy` with its Nov 29 fix
// (effects.js at dd71277), on a grid of at most 900 rows, so the toner keeps its grain at any size. The copies and the
// marks run on the GPU; his specks came from one serial random stream, ours from a seeded hash of each cell.
//
// A copy is five passes over the grid, and each is made from the last, so the copies stay on the GPU between draws: a
// drag of Copies makes each copy once, and a drag of anything after the copies (Streaks, Edges, a colour) makes none.

/** The grid's rows at most: a copier's grain, the same at any export. */
const COPY_ROWS = 900;

// One copy: the last one sharpened, then cut at the toner level, which wanders with the noise, a little soft
const COPY = `
uniform sampler2D u_l;
uniform sampler2D u_b;
uniform sampler2D u_noise;
uniform vec2 u_grid;
uniform float u_copy;
uniform float u_toner;
void main() {
  ivec2 p = ivec2(gl_FragCoord.xy);
  float L = texelFetch(u_l, p, 0).r, v = L + (L - texelFetch(u_b, p, 0).r) * 0.8;
  float t = 0.5 - 0.06 * u_toner + (vnoise(u_noise, vec2(float(p.x) / (u_grid.x * 0.1) + u_copy * 7.37, float(p.y) / (u_grid.y * 0.1))) - 0.5) * 0.12 * u_toner;
  o_col = vec4(smooth01(t - 0.08, t + 0.08, v), 0.0, 0.0, 1.0);
}`;

// The toner each cell takes: the copy's dark, the drum's streaks, the outline on a plain ground, specks and dropouts,
// and the lid-open band at the edges
const TONER = `
uniform sampler2D u_l;
uniform sampler2D u_ground; // the subject's softened distance from a plain ground
uniform sampler2D u_noise;
uniform bool u_plain;
uniform vec2 u_grid;
uniform vec3 u_amount;      // toner, streaks, edges
uniform int u_reach;        // the outline's reach, cells
uniform int u_seed;
uniform vec2 u_band;        // the edge band's width and its trail's, cells
float N(float x, float y) { return vnoise(u_noise, vec2(x, y)); }
float G(int x, int y) { return texelFetch(u_ground, ivec2(x, y), 0).r; }
void main() {
  ivec2 p = ivec2(gl_FragCoord.xy), last = ivec2(u_grid) - 1;
  int i = p.x, j = p.y;
  float fi = float(i), fj = float(j), cols = u_grid.x, rows = u_grid.y, toner = u_amount.x, edges = u_amount.z;
  float a = 1.0 - texelFetch(u_l, p, 0).r, n0 = N(fi * 0.9, 1.3);
  a += (n0 > 0.82 ? (n0 - 0.82) * 4.0 * u_amount.y : 0.0) * (0.6 + 0.4 * N(fi * 0.9, fj / (rows * 0.05)));
  if (u_plain && a < 0.5) {
    int d = u_reach;
    vec2 g = vec2(G(min(last.x, i + d), j) - G(max(0, i - d), j), G(i, min(last.y, j + d)) - G(i, max(0, j - d)));
    a = max(a, smooth01(0.11, 0.2, length(g)) * (0.8 + 0.2 * toner)); // crisp, as toner: a thin dark line, not a grey one
  }
  int k = (u_seed * 101 + 3) * 8;
  if (ghash(i, j, k) < 0.012 * toner) a = max(a, 0.7 + 0.3 * ghash(i, j, k + 1));
  if (a > 0.6 && ghash(i, j, k + 2) < 0.02 * toner) a *= 0.3;
  if (edges > 0.0) {
    int side = min(min(i, last.x - i), min(j, last.y - j));
    bool upright = (i < j && i < last.y - j) || (last.x - i < j && last.x - i < last.y - j);
    float w = u_band.x * (0.7 + 0.6 * N(float(upright ? j : i) / (rows * 0.04), (fi < cols / 2.0 ? 3.0 : 0.0) + (fj < rows / 2.0 ? 5.0 : 0.0)));
    float s = float(side);
    if (s < w) a = max(a, 0.92);
    else if (s < w + u_band.y && ghash(i, j, k + 3) < 0.5 * pow(1.0 - (s - w) / u_band.y, 2.0) * edges) a = max(a, 0.6 + 0.4 * ghash(i, j, k + 4));
  }
  o_col = vec4(clamp(a, 0.0, 1.0), 0.0, 0.0, 1.0);
}`;

// Paper and ink by the toner, the grid read between its cells at the drawn size
const PAPER = `
uniform sampler2D u_toner;
uniform vec3 u_paper;
uniform vec3 u_ink;
void main() {
  vec2 s = vec2(textureSize(u_toner, 0));
  float a = floor(bilin(u_toner, gl_FragCoord.xy * s / u_size).r * 256.0 + 0.5) / 256.0;
  o_col = vec4(mix(u_paper, u_ink, a) / 255.0, 1.0);
}`;

/**
 * A subject on a plain ground, judged before Light, which lifts a dark backdrop: its distance from the ground, a little
 * soft, or null on a busy or dark ground. It hangs on the grid alone, so it is kept with it.
 */
function groundOf(T0: Float32Array, cols: number, rows: number, sh: number): Float32Array | null {
  const { k, distance } = groundModel(T0, cols, rows);
  if (!distance) return null;
  const lifted = new Float32Array(T0.length);
  for (let i = 0; i < T0.length; i++) lifted[i] = T0[i] + (distance[i] - T0[i]) * k;
  return blur(lifted, cols, rows, sh);
}

const grounds: Kept<Float32Array | null> = new WeakMap();

const photocopyEffect: Effect = {
  shaders: [COPY, TONER, PAPER],
  render(gpu, input) {
    const { width: W, height: H } = input.full, { values, colours } = input, tone = steadyTone(input.tone); // a redraw a hair apart keeps its copies
    const rows = Math.min(H, COPY_ROWS), cols = Math.max(4, Math.round((W * rows) / H)), sh = Math.max(1, Math.round(rows / 300));
    const toner = num(values, "toner"), copies = num(values, "gens"), edges = num(values, "edges");
    const grid = readGrid(gpu, input.source, cols, rows), T0 = fieldOf(grid, cols, rows), fmt = gpu.floatOne;
    const ground = keptFor(grounds, grid, "ground", () => groundOf(T0, cols, rows, sh));
    // the toned light, then each copy made from the one before; each stays on the GPU while it is spare (gpu.kept),
    // so a drag of Copies, or of anything after the copies, makes only the ones it hasn't
    const light = `${tone.contrast}|${tone.light}`;
    const copyOf = (from: Surface, g: number) => {
      const B = boxBlur(gpu, from, sh * 2, 1, fmt), copy = gpu.target(cols, rows, fmt);
      gpu.draw(COPY, copy, { u_l: from, u_b: B, u_noise: gpu.noise, u_grid: [cols, rows], u_copy: g, u_toner: toner });
      const soft = boxBlur(gpu, copy, 1, 1, fmt);
      gpu.release(B, copy);
      return soft;
    };
    const copy = (g: number): Surface =>
      gpu.kept(grid, g ? `${light}|${toner}|${g}` : light, () => {
        if (!g) return gpu.upload(cols, rows, "r32f", toned(T0, tone.contrast, tone.light));
        const from = copy(g - 1), made = copyOf(from, g - 1);
        gpu.release(from);
        return made;
      });
    const L = copy(Math.ceil(copies)), groundSurface = ground ? gpu.uploadKept(cols, rows, "r32f", ground) : null, cover = gpu.target(cols, rows, fmt);
    gpu.draw(TONER, cover, {
      u_l: L,
      u_ground: groundSurface ?? L,
      u_noise: gpu.noise,
      u_plain: ground !== null,
      u_grid: [cols, rows],
      u_amount: [toner, num(values, "streaks"), edges],
      u_reach: sh,
      u_seed: input.seed,
      u_band: [(0.004 + 0.014 * edges) * rows, 0.012 * rows],
    });
    gpu.release(L, groundSurface);
    const out = gpu.target(input.size.width, input.size.height);
    gpu.draw(PAPER, out, { u_toner: cover, u_paper: colours.paper, u_ink: colours.ink });
    gpu.release(cover);
    return out;
  },
};

export default photocopyEffect;
