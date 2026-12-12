import type { Rgb } from "../engine/colour";
import { choice, type Effect, num } from "../engine/effect";
import { bilinear, blur, blur3, steadyTone, tunedColours } from "../engine/grid";
import { averagedMain } from "../engine/helpers/averaged";
import { type Kept, keptFor } from "../engine/helpers/kept";
import { LINEAR, oklab } from "../engine/helpers/oklab";
import { readGrid } from "../engine/helpers/read";
import { mulberry32 } from "../engine/random";

// Felt: the picture made of wool felt, its colours deeper and matte, each patch mottled and crinkled, loose fibres
// over it and a hairy band where two colours meet; a plain backdrop stays smooth, like the board the felt is laid on
// (Backdrop: Smooth keeps the backdrop's own colour, Felt felts everything, Board colour lays it on our Board colour).
// Ported from his `drawFelt` as his Nov 29 fix left it (effects.js at dd71277), with our own defaults and board. The
// colours are worked out a cell at a time on the CPU (a soft Kuwahara when Simplify is up, the backdrop grown in from
// the frame's edge, the dye) and kept until they change; the GPU works the felt's surface on the cells (pockets,
// ridges, mottle and the jitter of the hairy edges, from the same noise) and shades every pixel from them. Everything
// it reads is bytes, so it draws the same on a device that can't draw into floats.

/** The fibre tile's side, pixels: drawn once a size and seed, repeated over the frame. */
const TILE = 512;
const FELT_HP = 0.012, FELT_SOFT = 0.4, FELT_IN = 4;

const SURFACE = `
uniform sampler2D u_noise;
uniform vec4 u_k; // 1 / (2.3 × crinkle), 1 / crinkle, 1 / mottle, 1 / jitter: in cells
uniform vec3 u_o; // the seed's offsets into the noise, and Texture's strength (1.15 t)
float N(float x, float y) { return vnoise(u_noise, vec2(x, y)); }
void main() {
  vec2 h = floor(gl_FragCoord.xy) * 2.0; // a half grid: every other cell
  float i = h.x, j = h.y, ox = u_o.x, oy = u_o.y;
  float wx = N(i * u_k.x + ox + 3.1, j * u_k.x + oy) - 0.5, wy = N(i * u_k.x + ox + 17.3, j * u_k.x + oy + 9.4) - 0.5;
  float u = i * u_k.y + wx * 1.3, v = j * u_k.y + wy * 1.3, r1 = 1.0 - abs(2.0 * N(u * 1.3 + ox, v * 1.3 + oy) - 1.0);
  float p1 = N(u + ox + 70.0, v + oy + 11.0), p2 = N(u * 2.2 + ox + 13.0, v * 2.2 + oy + 29.0);
  float mot = 0.65 * N(i * u_k.z + ox + 90.0, j * u_k.z + oy + 5.0) + 0.35 * N(i * 2.3 * u_k.z + ox + 7.0, j * 2.3 * u_k.z + oy + 60.0);
  float th = u_o.z * (0.16 * (r1 * r1 - 0.45) - 0.34 * (p1 - 0.5) - 0.28 * (p2 - 0.5) + 0.18 * (mot - 0.5));
  float xh = 0.64 * (N(i * u_k.w + ox + 33.0, j * u_k.w + oy) - 0.5), yh = 0.64 * (N(i * u_k.w + ox + 51.0, j * u_k.w + oy + 77.0) - 0.5);
  o_col = vec4(th * 0.8 + 0.5, xh + 0.5, yh + 0.5, 1.0); // bytes: the pockets at 0.8, so they fit
}`;

const CELLS = `
uniform sampler2D u_half;
uniform int u_seed;
uniform float u_kT;
// engine/random.ts ghash's 32 bits, for his three values out of one hash
uint hashBits(int i, int j, int k) {
  uint h = uint(i) * 374761393u + uint(j) * 668265263u + uint(k) * 2147483647u;
  h = (h ^ (h >> 13u)) * 1274126177u;
  return h ^ (h >> 16u);
}
void main() {
  ivec2 c = ivec2(gl_FragCoord.xy), hs = textureSize(u_half, 0);
  ivec2 a = min(c >> 1, hs - 1), b = min(a + 1, hs - 1);
  vec2 f = vec2(c & 1) * 0.5;
  vec4 s = mix(mix(texelFetch(u_half, a, 0), texelFetch(u_half, ivec2(b.x, a.y), 0), f.x), mix(texelFetch(u_half, ivec2(a.x, b.y), 0), texelFetch(u_half, b, 0), f.x), f.y);
  uint hh = hashBits(c.x, c.y, u_seed) >> 2u;
  vec3 g = vec3(float(hh & 1023u), float((hh >> 10u) & 1023u), float((hh >> 20u) & 1023u)) / 1023.0;
  float tv = 0.5 + (s.x - 0.5) / 0.8 + u_kT * 0.14 * (g.x - 0.5), xv = s.y + 0.42 * (g.y - 0.5), yv = s.z + 0.42 * (g.z - 0.5);
  o_col = clamp(vec4(tv, xv, yv, 1.0), 0.0, 1.0);
}`;

const FELT = `
uniform sampler2D u_cells; // a cell's dyed colour, and how much of it is felt (the board elsewhere)
uniform sampler2D u_surf; // a cell's surface: deeper dye, and the jitter across and down
uniform sampler2D u_board; // the board's own colour, where the backdrop is smooth
uniform sampler2D u_fibres; // the fibre tile: 128 is none
uniform bool u_hasBoard;
uniform bool u_hasFibres;
uniform vec3 u_paper; // 0..255
uniform vec2 u_full;
uniform vec2 u_grid;
uniform vec4 u_k; // pixels a cell, the jitter's reach in cells, the fibres' dye and their light
vec3 felt(vec2 at) {
  vec2 g = (at + 0.5) / u_k.x;
  float m = bilin(u_cells, g).a;
  vec3 B = u_hasBoard ? bilin(u_board, (at + 0.5) * vec2(textureSize(u_board, 0)) / u_full).rgb * 255.0 : u_paper;
  if (m <= 0.002) return B / 255.0;
  vec4 S = bilin(u_surf, g);
  vec2 s = clamp(clamp(g - 0.5, vec2(0.0), u_grid - 1.0001) + (S.yz - 0.5) * u_k.y, vec2(0.0), u_grid - 1.0001); // each pixel reads its colour from a jittered point: a hairy edge
  vec3 C = bilin(u_cells, s + 0.5).rgb * 255.0;
  float dd = S.x - 0.5, fadd = 0.0;
  if (u_hasFibres) {
    float fv = floor(texelFetch(u_fibres, ivec2(mod(at, ${TILE}.0)), 0).r * 255.0 + 0.5) - 128.0;
    dd += fv * u_k.z;
    fadd = fv * u_k.w;
  }
  float z = clamp(floor((dd + 1.0) * 256.0 + 0.5), 0.0, 512.0) / 256.0 - 1.0;
  // the surface darkens it as deeper dye, the darker the richer: c^(1 + d/2) as well as × (1 + d/2)
  vec3 ln = max(vec3(-1.3), log(max(vec3(1.0), floor(C)) / 255.0)) * 0.5;
  C = C * exp(-z * ln) * (1.0 + 0.5 * z) + fadd;
  if (m < 1.0) C = B + (C - B) * m;
  return clamp(C, 0.0, 255.0) / 255.0;
}
${averagedMain("felt")}`;

/** His `feltCoons`: the field's edge ring as a Coons patch, each side averaged across the ring. */
function coons(f: Float32Array, cols: number, rows: number, ring: number): Float32Array {
  const top = new Float32Array(cols), bot = new Float32Array(cols), lef = new Float32Array(rows), rig = new Float32Array(rows), o = new Float32Array(cols * rows);
  for (let x = 0; x < cols; x++) {
    let a = 0, c = 0;
    for (let y = 0; y < ring; y++) {
      a += f[y * cols + x];
      c += f[(rows - 1 - y) * cols + x];
    }
    top[x] = a / ring;
    bot[x] = c / ring;
  }
  for (let y = 0; y < rows; y++) {
    let a = 0, c = 0;
    for (let x = 0; x < ring; x++) {
      a += f[y * cols + x];
      c += f[y * cols + cols - 1 - x];
    }
    lef[y] = a / ring;
    rig[y] = c / ring;
  }
  const c00 = (top[0] + lef[0]) / 2, c10 = (top[cols - 1] + rig[0]) / 2, c01 = (bot[0] + lef[rows - 1]) / 2, c11 = (bot[cols - 1] + rig[rows - 1]) / 2;
  for (let y = 0; y < rows; y++) {
    const v = y / Math.max(1, rows - 1);
    for (let x = 0; x < cols; x++) {
      const u = x / Math.max(1, cols - 1);
      o[y * cols + x] = (1 - v) * top[x] + v * bot[x] + (1 - u) * lef[y] + u * rig[y] - ((1 - u) * (1 - v) * c00 + u * (1 - v) * c10 + (1 - u) * v * c01 + u * v * c11);
    }
  }
  return o;
}

type Look = { readonly tone: { contrast: number; light: number; invert: boolean }; readonly simplify: number; readonly texture: number; readonly fuzz: number; readonly sc: number; readonly ground: string; readonly paper: Rgb };

/** The board's own colour on its coarse grid (Backdrop Smooth), or null. */
type Board = { readonly w: number; readonly h: number; readonly rgba: Uint8Array } | null;

/**
 * The board under a plain backdrop (his Nov 29 rule): grown in from the frame's edge on a coarser grid, against a
 * model of the ground (a Coons patch of the edge ring in OKLab), so a studio sweep counts as much as one even colour.
 * Returns the board's cells on the coarse grid and its own colour there, softened, or null for none.
 */
function boardOf(P2: Float32Array, cc: number, rr: number): { cb: Uint8Array; G: Float32Array[] } | null {
  const nc = cc * rr, cb = new Uint8Array(nc), La = new Float32Array(nc), Lc = new Float32Array(nc), Ld = new Float32Array(nc);
  for (let i = 0; i < nc; i++) {
    const o = oklab(LINEAR[P2[i * 3] | 0], LINEAR[P2[i * 3 + 1] | 0], LINEAR[P2[i * 3 + 2] | 0]);
    La[i] = o[0];
    Lc[i] = o[1];
    Ld[i] = o[2];
  }
  const [S0, S1, S2] = [La, Lc, Ld].map((f) => blur3(f, cc, rr, 1)); // a touch of grain does not stop the growth
  const gap = (a: number, b: number) => (S0[a] - S0[b]) ** 2 + (S1[a] - S1[b]) ** 2 + (S2[a] - S2[b]) ** 2; // squared: thresholds below are squared too
  const rw = Math.max(2, Math.round(Math.min(cc, rr) * 0.05)), [G0, G1, G2] = [S0, S1, S2].map((f) => coons(f, cc, rr, rw));
  const off2 = (k: number) => (S0[k] - G0[k]) ** 2 + (S1[k] - G1[k]) ** 2 + (S2[k] - G2[k]) ** 2;
  const hr = Math.max(1, rw >> 1), HB = [S0, S1, S2].map((f) => blur3(f, cc, rr, hr)), hp = (k: number) => Math.abs(S0[k] - HB[0][k]) + Math.abs(S1[k] - HB[1][k]) + Math.abs(S2[k] - HB[2][k]);
  const fits = (k: number) => off2(k) < 0.0009 && hp(k) < FELT_HP; // on the model (ΔE 0.03) and smooth there
  const side = [0, 0, 0, 0], sn = [0, 0, 0, 0], ringK: number[] = [];
  for (let j = 0; j < rr; j++)
    for (let i = 0; i < cc; i++) {
      const k = j * cc + i, w = [j < rw, j >= rr - rw, i < rw, i >= cc - rw];
      if (!(w[0] || w[1] || w[2] || w[3])) continue;
      const f = fits(k);
      ringK.push(k);
      for (let z = 0; z < 4; z++)
        if (w[z]) {
          sn[z]++;
          if (f) side[z]++;
        }
    }
  const shares = side.map((v, z) => v / Math.max(1, sn[z])), all = (side[0] + side[1] + side[2] + side[3]) / Math.max(1, sn[0] + sn[1] + sn[2] + sn[3]);
  const qu = new Int32Array(nc);
  let qt = 0, gL = 0;
  for (const k of ringK) gL += G0[k];
  gL /= Math.max(1, ringK.length); // a dark ground swallows the subject's own shadows (a jaw, a neck), so it stays felt
  if (Math.min(...shares) > 0.6 && all > 0.75 && gL > 0.45) {
    // every side mostly ground, so a sky over a busy field, or a street, is not one
    for (const k of ringK)
      if (!cb[k] && fits(k)) {
        cb[k] = 1;
        qu[qt++] = k;
      }
    const grow = (k: number, m: number) => {
      if (!cb[m] && gap(m, k) < 0.000324 && off2(m) < 0.0016) {
        cb[m] = 1;
        qu[qt++] = m;
      }
    }; // a small step from a ground cell, and near the model
    const run = (from: number) => {
      for (let qh = from; qh < qt; qh++) {
        const k = qu[qh], i = k % cc, j = (k / cc) | 0;
        if (i > 0) grow(k, k - 1);
        if (i < cc - 1) grow(k, k + 1);
        if (j > 0) grow(k, k - cc);
        if (j < rr - 1) grow(k, k + cc);
      }
    };
    run(0);
    const q2 = qt;
    for (let k = 0; k < nc; k++)
      if (!cb[k] && off2(k) < 0.0004 && hp(k) < FELT_HP * 0.5) {
        cb[k] = 1;
        qu[qt++] = k;
      } // ground shut in by the subject (between two stems)
    run(q2);
    // a patch the growth stopped short of, smooth inside and with no edge against the board (a soft corner of a cove, a
    // fog band), is ground too; a subject has an edge
    for (let pass = 0; pass < 2; pass++) {
      const lab = new Int32Array(nc).fill(-1), st: [number[], number, number][] = [];
      let nl = 0;
      for (let s0 = 0; s0 < nc; s0++) {
        if (cb[s0] || lab[s0] >= 0) continue;
        let ct = 0, hs = 0, eg = 0, en = 0;
        const cells = [s0];
        lab[s0] = nl;
        for (let h = 0; h < cells.length; h++) {
          const k = cells[h], i = k % cc, j = (k / cc) | 0;
          hs += hp(k);
          ct++;
          for (const m of [i > 0 ? k - 1 : -1, i < cc - 1 ? k + 1 : -1, j > 0 ? k - cc : -1, j < rr - 1 ? k + cc : -1]) {
            if (m < 0) continue;
            if (cb[m]) {
              eg += Math.sqrt(gap(k, m));
              en++;
            } else if (lab[m] < 0) {
              lab[m] = nl;
              cells.push(m);
            }
          }
        }
        st.push([cells, hs / ct, en ? eg / en : 1]);
        nl++;
      }
      let moved = 0;
      for (const [cells, h, e] of st)
        if (h < FELT_HP * 0.8 && e < 0.012 && cells.length < nc * 0.5) {
          for (const k of cells) cb[k] = 1;
          qt += cells.length;
          moved++;
        }
      if (!moved) break;
    }
  }
  if (qt < nc * 0.03 || qt > nc * 0.94) return null; // a sliver of edge or the whole frame: felt everything
  const seen = new Uint8Array(nc), comp = new Int32Array(nc); // crumbs of felt alone on the board (tufts, specks) join the board
  for (let s0 = 0; s0 < nc; s0++) {
    if (cb[s0] || seen[s0]) continue;
    let ct = 0;
    comp[ct++] = s0;
    seen[s0] = 1;
    for (let h = 0; h < ct; h++) {
      const k = comp[h], i = k % cc, j = (k / cc) | 0;
      for (const m of [i > 0 ? k - 1 : -1, i < cc - 1 ? k + 1 : -1, j > 0 ? k - cc : -1, j < rr - 1 ? k + cc : -1])
        if (m >= 0 && !cb[m] && !seen[m]) {
          seen[m] = 1;
          comp[ct++] = m;
        }
    }
    if (ct < nc * 0.0012) for (let h = 0; h < ct; h++) cb[comp[h]] = 1;
  }
  let bn = 0, sp = 0, eN = 0, eS = 0; // a backdrop sits close to its model everywhere: a sky with clouds, a beach and a sea do not
  for (let i = 0; i < nc; i++) {
    if (!cb[i]) continue;
    sp += off2(i);
    bn++;
    const x0 = i % cc, y0 = (i / cc) | 0;
    for (const [ex, ey] of [
      [1, 0],
      [0, 1],
      [-1, 0],
      [0, -1],
    ]) {
      // past the outline, a few cells into the felt: still on the model?
      const x1 = x0 + ex, y1 = y0 + ey;
      if (x1 < 0 || y1 < 0 || x1 >= cc || y1 >= rr || cb[y1 * cc + x1]) continue;
      const x3 = Math.min(cc - 1, Math.max(0, x0 + ex * FELT_IN)), y3 = Math.min(rr - 1, Math.max(0, y0 + ey * FELT_IN));
      eN++;
      if (off2(y3 * cc + x3) < 0.0036) eS++;
    }
  }
  // the share of the board's outline with no edge in the picture: the growth only ran out of ground (sand, a cloth,
  // fog), it did not meet a subject, so the felt would be torn islands
  if (!(Math.sqrt(sp / bn) < 0.03 && (eN ? eS / eN : 1) < FELT_SOFT)) return null;
  const br = Math.max(2, Math.round(rr * 0.03)), wt = blur3(Float32Array.from(cb), cc, rr, br); // the board's own colour, softly, from its cells only
  const G = [0, 1, 2].map((c) => {
    const f0 = new Float32Array(nc);
    for (let i = 0; i < nc; i++) f0[i] = cb[i] ? P2[i * 3 + c] : 0;
    const f = blur3(f0, cc, rr, br);
    for (let i = 0; i < nc; i++) f[i] = wt[i] > 0.01 ? f[i] / wt[i] : -1;
    return f;
  });
  const mean = [0, 0, 0];
  for (let i = 0; i < nc; i++) if (cb[i]) for (let c = 0; c < 3; c++) mean[c] += P2[i * 3 + c];
  for (let i = 0; i < nc; i++) if (G[0][i] < 0) for (let c = 0; c < 3; c++) G[c][i] = mean[c] / bn;
  return { cb, G };
}

/** His drawFelt's step 1: the picture's colours, tuned, flattened into patches by Simplify (a soft Kuwahara: eight windows round each cell, the calmest weighted most). */
export function flattened(data: Uint8Array, cols: number, rows: number, H: number, look: Pick<Look, "tone" | "simplify">): Float32Array[] {
  const n = cols * rows, q = H / rows;
  const C = [new Float32Array(n), new Float32Array(n), new Float32Array(n)], tuned = tunedColours(data, look.tone);
  for (let i = 0; i < n; i++) for (let c = 0; c < 3; c++) C[c][i] = tuned[i * 3 + c];
  const R = (look.simplify * 0.014 * H) / q;
  if (R >= 1) {
    const L = new Float32Array(n), L2 = new Float32Array(n), rb = Math.max(1, Math.round(R * 0.45));
    for (let i = 0; i < n; i++) {
      const l = 0.2126 * C[0][i] + 0.7152 * C[1][i] + 0.0722 * C[2][i];
      L[i] = l;
      L2[i] = l * l;
    }
    const [W0, W1, W2, Wt] = [C[0], C[1], C[2], L].map((f) => blur3(f, cols, rows, rb)), B4 = blur3(L2, cols, rows, rb), calm = new Uint8Array(n);
    for (let i = 0; i < n; i++) {
      const ml = Wt[i], v0 = B4[i] - ml * ml, vr = v0 > 0 ? v0 : 0, z4 = (vr * vr) / 1600, w = 1 / (1 + z4 * z4);
      Wt[i] = w;
      W0[i] *= w;
      W1[i] *= w;
      W2[i] *= w;
      calm[i] = v0 < 6 ? 1 : 0;
    }
    const DX: number[] = [], DY: number[] = [];
    for (let k = 0; k < 8; k++) {
      DX.push(Math.round(Math.cos((k * Math.PI) / 4) * R * 0.75));
      DY.push(Math.round(Math.sin((k * Math.PI) / 4) * R * 0.75));
    }
    for (let j = 0, k = 0; j < rows; j++)
      for (let i = 0; i < cols; i++, k++) {
        if (calm[k]) continue; // a calm patch keeps its own (sharp) colour: most of a flat artwork, and fast
        let ws = 0, a = 0, b = 0, c = 0;
        for (let z = 0; z < 8; z++) {
          const u = i + DX[z], v = j + DY[z], m = (v < 0 ? 0 : v >= rows ? rows - 1 : v) * cols + (u < 0 ? 0 : u >= cols ? cols - 1 : u);
          ws += Wt[m];
          a += W0[m];
          b += W1[m];
          c += W2[m];
        }
        C[0][k] = a / ws;
        C[1][k] = b / ws;
        C[2][k] = c / ws;
      }
  }
  return C;
}

/** Where the backdrop is (bg, 1 a cell; gn of them), the felt's share of each cell, and the board's own colour where it stays smooth. */
export type Backdrop = { readonly bg: Uint8Array; readonly gn: number; readonly share: Float32Array; readonly board: Board };

/**
 * His drawFelt's step 2, the backdrop: a cut-out's transparent part, or an even colour grown in from the frame's edge
 * (`grown`, the board on the coarse grid, asked for only then), its outline decided near the edge by the flattened
 * colours C. The felt's share of each cell: a cut-out keeps its own soft edge; else the backdrop's cells, softened by a
 * box.
 */
export function backdropOf(data: Uint8Array, cols: number, rows: number, C: readonly Float32Array[], ground: string, grown: () => { b: ReturnType<typeof boardOf>; cc: number; rr: number }): Backdrop {
  const n = cols * rows, bg = new Uint8Array(n);
  let alphaM = false, board: Board = null;
  if (ground !== "felt") {
    for (let i = 0; i < n && !alphaM; i++) alphaM = data[i * 4 + 3] < 128;
    if (alphaM) for (let i = 0; i < n; i++) bg[i] = data[i * 4 + 3] < 128 ? 1 : 0;
    else {
      const { b, cc, rr } = grown();
      if (b) {
        const { cb, G } = b, nc = cc * rr, g = blur3(Float32Array.from(cb), cc, rr, 1), fx = cc / cols, fy = rr / rows; // the outline smoothed
        const at = (i: number) => Math.min(nc - 1, i);
        for (let j = 0, k = 0; j < rows; j++)
          for (let i = 0; i < cols; i++, k++) {
            const u = (i + 0.5) * fx, w = (j + 0.5) * fy, ci = Math.min(cc - 1, Math.max(0, u - 0.5) | 0), cj = Math.min(rr - 1, Math.max(0, w - 0.5) | 0), q0 = cj * cc + ci, q1 = at(q0 + cc);
            const g0 = g[q0], g1 = g[at(q0 + 1)], g2 = g[q1], g3 = g[at(q1 + 1)];
            if (g0 > 0.9 && g1 > 0.9 && g2 > 0.9 && g3 > 0.9) {
              bg[k] = 1;
              continue;
            }
            if (g0 < 0.1 && g1 < 0.1 && g2 < 0.1 && g3 < 0.1) continue;
            const v = bilinear(g, cc, rr, u, w);
            if (v > 0.9) bg[k] = 1;
            else if (v > 0.1) {
              // near the outline the fine pixels decide, by the board's colour there
              const o = oklab(LINEAR[C[0][k] | 0], LINEAR[C[1][k] | 0], LINEAR[C[2][k] | 0]);
              const b0 = oklab(LINEAR[bilinear(G[0], cc, rr, u, w) | 0], LINEAR[bilinear(G[1], cc, rr, u, w) | 0], LINEAR[bilinear(G[2], cc, rr, u, w) | 0]);
              bg[k] = Math.hypot(o[0] - b0[0], o[1] - b0[1], o[2] - b0[2]) < 0.06 ? 1 : 0;
            }
          }
        if (ground === "smooth") {
          const rgba = new Uint8Array(nc * 4);
          for (let i = 0; i < nc; i++) {
            for (let c = 0; c < 3; c++) rgba[i * 4 + c] = Math.round(Math.max(0, Math.min(255, G[c][i])));
            rgba[i * 4 + 3] = 255;
          }
          board = { w: cc, h: rr, rgba };
        }
      }
    }
  }
  let gn = 0;
  for (let i = 0; i < n; i++) gn += bg[i];
  const M = new Float32Array(n);
  for (let i = 0; i < n; i++) M[i] = alphaM ? data[i * 4 + 3] / 255 : bg[i] ? 0 : 1;
  return { bg, gn, share: alphaM ? M : blur(M, cols, rows, 1), board };
}

/**
 * His drawFelt's step 3: the felt's dyed colours (Texture), grown out under the backdrop as far as its hairy edge can
 * reach (Fuzz and Scale) so a jittered read near the outline still finds felt; the rest is the Board colour. Four
 * bytes a cell: the colour and the felt's share.
 */
export function dyedCells(C0: readonly Float32Array[], { bg, gn, share }: Backdrop, cols: number, rows: number, H: number, look: Pick<Look, "texture" | "fuzz" | "sc" | "paper">): Uint8Array {
  const n = cols * rows, q = H / rows, t = look.texture, C = [new Float32Array(n), new Float32Array(n), new Float32Array(n)];
  const e = 1 + 0.53 * t, lo = 7 * t, hi = 255 - 57.6 * t, dye = Float32Array.from({ length: 256 }, (_, v) => lo + (hi - lo) * (v / 255) ** e);
  const has = new Uint8Array(n), at = (v: number) => (v < 0 ? 0 : v > 255 ? 255 : v | 0);
  for (let c = 0; c < 3; c++) {
    const from = C0[c], to = C[c];
    for (let i = 0; i < n; i++) if (!bg[i]) to[i] = dye[at(from[i])];
  }
  for (let i = 0; i < n; i++) has[i] = bg[i] ? 0 : 1;
  const A = (0.0008 + 0.006 * look.fuzz * look.fuzz) * H * look.sc, reach = Math.ceil(A / q) + 3;
  if (gn) {
    // layer by layer from the outline: each new cell takes the mean of its felt neighbours (only the outline is visited)
    const mark = new Uint8Array(n), [C0r, C1r, C2r] = C;
    let front = new Int32Array(n), fn = 0, next = new Int32Array(n);
    for (let k = 0; k < n; k++) {
      if (has[k]) continue;
      const i = k % cols, j = (k / cols) | 0;
      if ((i > 0 && has[k - 1]) || (i < cols - 1 && has[k + 1]) || (j > 0 && has[k - cols]) || (j < rows - 1 && has[k + cols])) {
        front[fn++] = k;
        mark[k] = 1;
      }
    }
    let vals = new Float32Array(Math.max(1, fn) * 3);
    for (let p = 0; p < reach && fn; p++) {
      if (vals.length < fn * 3) vals = new Float32Array(fn * 3);
      else vals.fill(0, 0, fn * 3);
      for (let z = 0; z < fn; z++) {
        const k = front[z], i = k % cols, j = (k / cols) | 0;
        let m = 0;
        // its felt neighbours, left, right, up and down, summed in that order
        for (let s = 0; s < 4; s++) {
          const o = s === 0 ? (i > 0 ? k - 1 : -1) : s === 1 ? (i < cols - 1 ? k + 1 : -1) : s === 2 ? (j > 0 ? k - cols : -1) : j < rows - 1 ? k + cols : -1;
          if (o >= 0 && has[o]) {
            vals[z * 3] += C0r[o];
            vals[z * 3 + 1] += C1r[o];
            vals[z * 3 + 2] += C2r[o];
            m++;
          }
        }
        vals[z * 3] /= m;
        vals[z * 3 + 1] /= m;
        vals[z * 3 + 2] /= m;
      }
      for (let z = 0; z < fn; z++) {
        const k = front[z];
        C0r[k] = vals[z * 3];
        C1r[k] = vals[z * 3 + 1];
        C2r[k] = vals[z * 3 + 2];
        has[k] = 1;
      }
      let nn = 0;
      for (let z = 0; z < fn; z++) {
        const k = front[z], i = k % cols, j = (k / cols) | 0;
        for (let s = 0; s < 4; s++) {
          const o = s === 0 ? (i > 0 ? k - 1 : -1) : s === 1 ? (i < cols - 1 ? k + 1 : -1) : s === 2 ? (j > 0 ? k - cols : -1) : j < rows - 1 ? k + cols : -1;
          if (o >= 0 && !has[o] && !mark[o]) {
            mark[o] = 1;
            next[nn++] = o;
          }
        }
      }
      [front, next] = [next, front];
      fn = nn;
    }
  }
  // bytes, rounded as Math.round would (every value here is at least 0 once clamped)
  const cells = new Uint8Array(n * 4), paper = look.paper, byte = (v: number) => (v <= 0 ? 0 : v >= 255 ? 255 : (v + 0.5) | 0);
  for (let c = 0; c < 3; c++) {
    const from = C[c], fill = byte(paper[c]);
    for (let i = 0, o = c; i < n; i++, o += 4) cells[o] = has[i] ? byte(from[i]) : fill;
  }
  for (let i = 0, o = 3; i < n; i++, o += 4) cells[o] = byte(share[i] * 255);
  return cells;
}

/** His `feltFibres`: a seamless tile of loose fibres, short curved strokes, light and dark; 128 is none. */
export function fibresOf(H: number, sc: number, seed: number): Uint8Array {
  const canvas = new OffscreenCanvas(TILE, TILE), fx = canvas.getContext("2d", { willReadFrequently: true });
  if (!fx) throw new Error("No 2D canvas to draw the fibres on.");
  const cell = 0.006 * H * sc, cnt = Math.round(((TILE * TILE) / (cell * cell)) * 0.8), r = mulberry32(seed * 131 + 77);
  fx.fillStyle = "#808080";
  fx.fillRect(0, 0, TILE, TILE);
  fx.lineCap = "round";
  fx.lineWidth = Math.max(0.6, 0.0009 * H);
  for (const [col, share] of [
    ["rgba(255,255,255,0.4)", 0.55],
    ["rgba(0,0,0,0.35)", 0.45],
  ] as const) {
    fx.strokeStyle = col;
    fx.beginPath();
    for (let f = 0; f < cnt * share; f++) {
      const x0 = r() * TILE, y0 = r() * TILE, a = r() * 6.283, L = (0.003 + 0.009 * r() ** 2) * H * sc, b = (r() - 0.5) * 2.4, ca = Math.cos(a), sa = Math.sin(a), x1 = x0 + ca * L, y1 = y0 + sa * L;
      const mx = (x0 + x1) / 2 - sa * L * b * 0.5, my = (y0 + y1) / 2 + ca * L * b * 0.5, lo = Math.min(x0, x1, mx), hi = Math.max(x0, x1, mx), lo2 = Math.min(y0, y1, my), hi2 = Math.max(y0, y1, my);
      const XS = lo < 2 ? [0, TILE] : hi > TILE - 2 ? [0, -TILE] : [0], YS = lo2 < 2 ? [0, TILE] : hi2 > TILE - 2 ? [0, -TILE] : [0]; // a fibre over the tile's edge comes back on the other side: no seam
      for (const dx of XS)
        for (const dy of YS) {
          fx.moveTo(x0 + dx, y0 + dy);
          fx.quadraticCurveTo(mx + dx, my + dy, x1 + dx, y1 + dy);
        }
    }
    fx.stroke();
  }
  const D = fx.getImageData(0, 0, TILE, TILE).data, out = new Uint8Array(TILE * TILE * 4);
  for (let i = 0; i < TILE * TILE; i++) out[i * 4] = D[i * 4];
  return out;
}

const flats: Kept<Float32Array[]> = new WeakMap();
const boards: Kept<ReturnType<typeof boardOf>> = new WeakMap();
const backdrops: Kept<Backdrop> = new WeakMap();
const kept: Kept<Uint8Array> = new WeakMap();
const fibreTiles = new Map<string, Uint8Array>();

const felt: Effect = {
  shaders: [SURFACE, CELLS, FELT],
  render(gpu, input) {
    const { width: W, height: H } = input.full, { values, colours } = input, tone = steadyTone(input.tone), seed = input.seed;
    const rows = Math.max(120, Math.min(1000, Math.round(H / 1.4))), cols = Math.max(8, Math.round((W * rows) / H)), q = H / rows;
    const rr = Math.min(rows, 300), cc = Math.max(4, Math.round((W * rr) / H));
    const look: Look = { tone, simplify: num(values, "simplify"), texture: num(values, "texture"), fuzz: num(values, "fuzz"), sc: 0.55 + 0.9 * num(values, "scale"), ground: choice(values, "ground"), paper: colours.paper };
    const grid = readGrid(gpu, input.source, cols, rows);
    // kept a step at a time: the flattened colours (tone, Simplify), the backdrop (and Backdrop), the dyed cells (the rest)
    const k1 = `${H}|${tone.contrast}|${tone.light}|${tone.invert}|${look.simplify}`, k2 = `${k1}|${look.ground}`, key = `${k2}|${look.texture}|${look.fuzz}|${look.sc}|${look.paper.join()}`;
    const C = keptFor(flats, grid, k1, () => flattened(grid, cols, rows, H, look), 2);
    const back = keptFor(backdrops, grid, k2, () =>
      backdropOf(grid, cols, rows, C, look.ground, () => {
        const coarse = readGrid(gpu, input.source, cc, rr);
        return { b: keptFor(boards, coarse, `${tone.contrast}|${tone.light}|${tone.invert}`, () => boardOf(tunedColours(coarse, look.tone), cc, rr), 2), cc, rr };
      }), 2);
    const cells = keptFor(kept, grid, key, () => dyedCells(C, back, cols, rows, H, look)), board = back.board;
    // the surface: crinkled pockets, soft ridges and a slow mottle on a half grid, then a fine speckle and the jitter a cell
    const t = look.texture, sc = look.sc, r = mulberry32(seed * 811 + 5), ox = r() * 97, oy = r() * 97;
    const cr = (0.014 * H * sc) / q, mo = (0.05 * H * sc) / q, jc = (0.0035 * H * sc) / q, hc = Math.ceil(cols / 2) + 1, hr = Math.ceil(rows / 2) + 1;
    const half = gpu.target(hc, hr);
    gpu.draw(SURFACE, half, { u_noise: gpu.noise, u_k: [1 / (2.3 * cr), 1 / cr, 1 / mo, 1 / jc], u_o: [ox, oy, 1.15 * t] });
    const surf = gpu.target(cols, rows);
    gpu.draw(CELLS, surf, { u_half: half, u_seed: seed, u_kT: 1.15 * t });
    gpu.release(half);
    // loose fibres: a seamless tile, drawn once a size and seed
    const fibres = num(values, "fibres");
    let tile = null;
    if (fibres > 0) {
      const fk = `${Math.round(H * sc)}|${Math.round(H)}|${seed}`;
      let data = fibreTiles.get(fk);
      if (!data) {
        data = fibresOf(H, sc, seed);
        fibreTiles.set(fk, data);
        if (fibreTiles.size > 2) fibreTiles.delete(fibreTiles.keys().next().value!);
      }
      tile = gpu.uploadKept(TILE, TILE, "rgba8", data);
    }
    const ct = gpu.uploadKept(cols, rows, "rgba8", cells), bt = board ? gpu.uploadKept(board.w, board.h, "rgba8", board.rgba) : null;
    const A = (0.0008 + 0.006 * look.fuzz * look.fuzz) * H * sc, out = gpu.target(input.size.width, input.size.height);
    gpu.draw(FELT, out, {
      u_cells: ct,
      u_surf: surf,
      u_board: bt ?? ct,
      u_fibres: tile ?? ct,
      u_hasBoard: bt !== null,
      u_hasFibres: tile !== null,
      u_paper: [...look.paper],
      u_full: [W, H],
      u_grid: [cols, rows],
      u_k: [q, (2 * A) / q, (fibres * 0.5) / 128, (fibres * 6) / 128],
    });
    gpu.release(surf, ct, bt, tile);
    return out;
  },
};

export default felt;
