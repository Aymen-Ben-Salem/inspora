import { choice, type Effect, num } from "../engine/effect";
import { windowOf } from "../engine/gpu/passes";
import { clamp01, steadyTone } from "../engine/grid";
import { averagedMain } from "../engine/helpers/averaged";
import { type Kept, keptFor } from "../engine/helpers/kept";
import { liftOffGround, ownColours } from "../engine/helpers/material";
import { LINEAR, oklab } from "../engine/helpers/oklab";
import { readGrid } from "../engine/helpers/read";
import { ghash, mulberry32, valueNoise } from "../engine/random";
import { BEAD_COLOURS, KIT } from "./perler-colours";

// Fuse beads: the picture in fuse beads on a black pegboard, square or hex rows, in its own colours or in real bead
// colours, part of it ironed (the beads melt flat into squares or hexagons round a pinpoint hole beside loose round
// ones), with rows of empty pegs round it. Ported from his `drawPerler` as his Nov 29 fix left it (effects.js at
// dd71277), with our own defaults. Each peg's colour and melt are worked out on the CPU (the iron's trail, patches or
// an even heat, and the heat spreading a bead or three past it); every pixel is then shaded on the GPU from its
// nearest peg, so one pass draws any melt and either grid.

const R3 = Math.sqrt(3) / 2;
const BEAD_LAB = BEAD_COLOURS.map(([r, g, b]) => oklab(LINEAR[r], LINEAR[g], LINEAR[b]));

const BOARD = `
uniform sampler2D u_pegs; // a peg's colour, 0..1, and its melt (-1: an empty peg)
uniform sampler2D u_face; // a bead's top colour: a touch richer and brighter as it melts
uniform vec2 u_full;
uniform vec3 u_lay; // the pitch across, the row's height, the first column's left edge: full pixels
uniform ivec4 u_grid; // columns, rows, empty pegs round the picture
uniform bool u_hex;
const float R3 = 0.8660254037844386;
const vec2 LIT = vec2(-0.45, -0.893);
float shiftOf(int j) { return u_hex && ((j - u_grid.z) & 1) != 0 ? u_lay.x * 0.5 : 0.0; }
// the shape's edge distance: a circle of radius a blended (m) into the cell's square or pointy-top hexagon
float shapeOf(float ux, float vy, float rr, float a, float m) {
  float ax = abs(ux), mx = u_hex ? max(ax, max(abs(0.5 * ux + R3 * vy), abs(0.5 * ux - R3 * vy))) : max(ax, abs(vy));
  return a + ((mx > 1e-6 ? a * rr / mx : a) - a) * m - rr;
}
float pow6(float v) { float s = v * v * v; return v > 0.0 ? s * s : 0.0; }
vec3 bead(vec2 at) {
  float p = u_lay.x, rh = u_lay.y, ox = u_lay.z, xc = at.x + 0.5, yc = at.y + 0.5;
  int cols = u_grid.x, rows = u_grid.y;
  int ja = u_hex ? clamp(int(floor(yc / rh - 0.5)), 0, rows - 1) : min(rows - 1, int(floor(yc / rh))), jb = u_hex ? min(rows - 1, ja + 1) : ja;
  ivec2 k = ivec2(-1);
  float best = 1e18, dx = 0.0, dy = 0.0;
  for (int j = ja; j <= jb; j++) {
    float sh = shiftOf(j);
    int i = u_hex ? int(floor((xc - ox - sh) / p - 0.5 + 0.5)) : int(floor((xc - ox) / p));
    if (i < 0 || i >= cols) continue;
    float ex = xc - (ox + sh + (float(i) + 0.5) * p), ey = yc - (float(j) + 0.5) * rh, d2 = ex * ex + ey * ey;
    if (d2 < best) { best = d2; k = ivec2(i, j); dx = ex; dy = ey; }
  }
  vec3 board = vec3(0.0);
  if (k.x < 0) return board;
  vec4 peg = texelFetch(u_pegs, k, 0);
  vec3 C = peg.rgb;
  if (peg.a < 0.0) return mix(board, C, clamp(max(0.55, p * 0.024) + 0.5 - abs(sqrt(best) - p * 0.36), 0.0, 1.0)); // an empty peg: a thin ring
  float t = peg.a, a0 = u_hex ? 0.41 : 0.445, h0 = u_hex ? 0.145 : 0.165; // a loose bead: 0.82 of the pitch on the hex board, 0.89 on the square one
  float A = p * (a0 + (0.4985 - a0) * t), m = 0.94 * smoothstep(0.04, 0.75, t), w = p * 0.05 * pow(1.0 - t, 1.2), rhh = p * (0.04 + h0 * (1.0 - t) * (1.0 - t));
  float Bo = max(0.8, p * (0.07 * (1.0 - t) + 0.022)), Bi = max(0.7, p * (0.07 * (1.0 - t) + 0.018)), Sg = 0.24 * (1.0 - 0.75 * t), Hw = p * (0.12 * (1.0 - t) + 0.025), Ed = 1.0 - 0.75 * t * t;
  vec3 c = mix(board, C, 0.11); // the board under the bead
  float uy = dy - w * 0.5, rho = max(length(vec2(dx, uy)), 1e-6);
  float aB = clamp(shapeOf(dx, uy, rho, A, m) + 0.5, 0.0, 1.0);
  if (aB > 0.0) c = mix(c, C * (0.42 - 0.14 * clamp((uy + w) / (A + w), 0.0, 1.0)), aB); // the outer wall below the top
  uy = dy + w * 0.5;
  rho = max(length(vec2(dx, uy)), 1e-6);
  float eo = shapeOf(dx, uy, rho, A, m), aT = clamp(eo + 0.5, 0.0, 1.0);
  if (aT > 0.0) {
    vec2 r = vec2(dx, uy) / rho, nrm = r; // the outward normal: radial for a round bead, the side's own for a flat one
    if (m > 0.0) {
      vec2 pn = vec2(0.0);
      if (u_hex) {
        float ax = abs(dx), t1 = 0.5 * dx + R3 * uy, t2 = 0.5 * dx - R3 * uy, a1 = abs(t1), a2 = abs(t2);
        if (ax >= a1 && ax >= a2) pn.x = sign(dx);
        else if (a1 >= a2) pn = vec2(0.5, R3) * sign(t1);
        else pn = vec2(0.5, -R3) * sign(t2);
      } else if (abs(dx) > abs(uy)) pn.x = sign(dx);
      else pn.y = sign(uy);
      nrm += (pn - nrm) * m;
    }
    float f = dot(nrm, LIT), fi = -dot(r, LIT), ei = rho - rhh;
    float bO = 1.0 + (clamp(0.5 + 0.55 * f, 0.22, 1.12) - 1.0) * Ed, bI = 1.04 + 0.22 * fi;
    float so = clamp(eo / Bo, 0.0, 1.0), si = clamp(ei / Bi, 0.0, 1.0), eO = so * (2.0 - so), eI = si * (2.0 - si);
    float sh = (bO + (1.0 - bO) * eO) * (bI + (1.0 - bI) * eI) * (1.0 + 0.05 * t * dot(vec2(dx, uy), LIT) / A);
    float sp = Sg * (pow6(f) * 4.0 * so * (1.0 - so) + 0.6 * pow6(fi) * 4.0 * si * (1.0 - si));
    vec3 fc = texelFetch(u_face, k, 0).rgb * sh + sp;
    float aH = clamp(0.5 - ei, 0.0, 1.0);
    if (aH > 0.0) { // the bore: its far (upper) wall in view, fading down to the board
      float dIn = uy + sqrt(max(0.0, rhh * rhh - dx * dx)), wl = dIn < Hw ? 0.4 * pow(1.0 - dIn / Hw, 1.6) : 0.0;
      fc = mix(fc, board * 0.5 + C * (0.03 + wl), aH);
    }
    c = mix(c, fc, aT);
  }
  return clamp(c, 0.0, 1.0);
}
${averagedMain("bead")}`;

/** The board's layout in the full render's pixels (his): pitch, rows, columns, the first column's edge, empty pegs. */
export type Layout = { readonly hex: boolean; readonly rows: number; readonly cols: number; readonly rh: number; readonly p: number; readonly ox: number; readonly b: number };

export function layoutOf(W: number, H: number, detail: number, hex: boolean, border: number): Layout {
  const rows = Math.max(4, Math.round(detail)), rh = H / rows, p = hex ? rh / R3 : rh, cols = Math.max(3, Math.floor(hex ? W / p - 0.5 : W / p));
  const ox = (W - (cols + (hex ? 0.5 : 0)) * p) / 2, b = Math.max(0, Math.min(Math.round(border), Math.floor(rows / 6), Math.floor((cols - 3) / 2)));
  return { hex, rows, cols, rh, p, ox, b };
}

type Iron = { readonly ironed: number; readonly iron: string; readonly seed: number; readonly beads: string };

/** Each peg: its colour and melt (-1 for an empty peg), four floats, and a bead's top colour, four floats. */
export function pegsOf(P: Float32Array, L: Layout, look: Iron): { pegs: Float32Array; face: Float32Array } {
  const { hex, rows, cols, rh, p, ox, b } = L, pc = cols - 2 * b, pr = rows - 2 * b, sc = hex ? 2 : 1, n = cols * rows, seed = look.seed;
  const shiftOf = (j: number) => (hex && (j - b) & 1 ? p / 2 : 0);
  const CR = new Float32Array(n), CG = new Float32Array(n), CB = new Float32Array(n), K = new Uint8Array(n), T = new Float32Array(n);
  const pal = look.beads === "perler" ? BEAD_LAB.length : look.beads === "kit" ? KIT : 0;
  const inPic = (i: number, j: number) => j >= b && j < rows - b && i >= b && i < cols - b - (shiftOf(j) ? 1 : 0);
  const beads: number[] = [];
  for (let j = 0; j < rows; j++)
    for (let i = 0; i < cols; i++) {
      if (!inPic(i, j)) continue;
      const k = j * cols + i, q = (j - b) * pc * sc + (i - b) * sc + (shiftOf(j) ? 1 : 0);
      let r = 0, g = 0, bl = 0;
      for (let h = 0; h < sc; h++) {
        r += P[(q + h) * 3];
        g += P[(q + h) * 3 + 1];
        bl += P[(q + h) * 3 + 2];
      }
      r /= sc * 255;
      g /= sc * 255;
      bl /= sc * 255;
      if (pal) {
        // the nearest real bead colour, in OKLab
        const o = oklab(LINEAR[Math.round(r * 255)], LINEAR[Math.round(g * 255)], LINEAR[Math.round(bl * 255)]);
        let best = 0, bd = 1e9;
        for (let c = 0; c < pal; c++) {
          const Q = BEAD_LAB[c], dd = (o[0] - Q[0]) ** 2 + (o[1] - Q[1]) ** 2 + (o[2] - Q[2]) ** 2;
          if (dd < bd) {
            bd = dd;
            best = c;
          }
        }
        [r, g, bl] = BEAD_COLOURS[best].map((v) => v / 255);
      }
      CR[k] = r;
      CG[k] = g;
      CB[k] = bl;
      K[k] = 1;
      beads.push(k);
    }
  // empty pegs round the picture: thin rings that catch a little of the nearest bead's colour
  for (let j = 0; j < rows; j++)
    for (let i = 0; i < cols; i++) {
      const k = j * cols + i;
      if (K[k]) continue;
      const jj = Math.max(b, Math.min(rows - b - 1, j)), ii = Math.max(b, Math.min(cols - b - 1 - (shiftOf(jj) ? 1 : 0), i)), kk = jj * cols + ii;
      const f = 0.34 * 0.8 ** Math.max(0, Math.max(Math.abs(jj - j), Math.abs(ii - i)) - 1);
      CR[k] = 0.02 + CR[kk] ** 2.2 * f;
      CG[k] = 0.02 + CG[kk] ** 2.2 * f;
      CB[k] = 0.02 + CB[kk] ** 2.2 * f;
    }
  // the iron: which beads melted. A trail (the iron dragged in a seeded curve), blotchy patches, or every bead evenly.
  const nb = beads.length, ironed = clamp01(look.ironed);
  if (look.iron === "even") for (const k of beads) T[k] = clamp01(ironed + (ghash(k % cols, (k / cols) | 0, seed) - 0.5) * 0.08 * Math.min(ironed, 1 - ironed) * 4);
  else if (ironed > 0) {
    const F = new Float32Array(nb), r = mulberry32(seed * 131 + 7);
    if (look.iron === "patches") {
      const z = Math.max(2, pr / 4), o1 = seed * 13.7, o2 = seed * 5.3;
      beads.forEach((k, m) => {
        const j = (k / cols) | 0, u = (k % cols) + (shiftOf(j) ? 0.5 : 0), v = j * (hex ? R3 : 1);
        F[m] = 0.68 * valueNoise(u / z + o1, v / z + o2) + 0.32 * valueNoise(u / (z * 0.35) + o2, v / (z * 0.35) + o1);
      });
    } else {
      // a Catmull-Rom curve through six seeded points that wander and turn, in picture heights
      const X0 = ox + b * p, Y0 = b * rh, pw = (cols - 2 * b) * p, ph = (rows - 2 * b) * rh, pts: [number, number][] = [];
      let px = 0.15 + 0.7 * r(), py = 0.15 + 0.7 * r(), ang = r() * 6.283;
      for (let c = 0; c < 6; c++) {
        pts.push([X0 + px * pw, Y0 + py * ph]);
        ang += (r() < 0.5 ? -1 : 1) * (0.6 + 1.1 * r());
        const st = 0.28 + 0.2 * r();
        px += (Math.cos(ang) * st * ph) / pw;
        py += Math.sin(ang) * st;
        if (px < 0.08 || px > 0.92) {
          ang = Math.PI - ang;
          px = Math.max(0.08, Math.min(0.92, px));
        }
        if (py < 0.08 || py > 0.92) {
          ang = -ang;
          py = Math.max(0.08, Math.min(0.92, py));
        }
      }
      const path: number[][] = [];
      for (let c = 0; c < pts.length - 1; c++) {
        const a0 = pts[Math.max(0, c - 1)], a1 = pts[c], a2 = pts[c + 1], a3 = pts[Math.min(pts.length - 1, c + 2)];
        for (let q = 0; q < 16; q++) {
          const t = q / 16, t2 = t * t, t3 = t2 * t;
          path.push([0, 1].map((e) => 0.5 * (2 * a1[e] + (-a0[e] + a2[e]) * t + (2 * a0[e] - 5 * a1[e] + 4 * a2[e] - a3[e]) * t2 + (-a0[e] + 3 * a1[e] - 3 * a2[e] + a3[e]) * t3)));
        }
      }
      path.push(pts[pts.length - 1]);
      beads.forEach((k, m) => {
        const j = (k / cols) | 0, cx = ox + shiftOf(j) + ((k % cols) + 0.5) * p, cy = (j + 0.5) * rh;
        let best = 1e18;
        for (let q = 0; q < path.length - 1; q++) {
          const [ax, ay] = path[q], [bx, by] = path[q + 1], dx = bx - ax, dy = by - ay, l2 = dx * dx + dy * dy || 1;
          const t = Math.max(0, Math.min(1, ((cx - ax) * dx + (cy - ay) * dy) / l2)), ex = ax + dx * t - cx, ey = ay + dy * t - cy;
          best = Math.min(best, ex * ex + ey * ey);
        }
        F[m] = -Math.sqrt(best) + (valueNoise((cx / p) * 0.7 + seed, (cy / p) * 0.7) - 0.5) * p * 0.9; // a ragged edge, as a hand-held iron leaves
      });
    }
    const sorted = Float32Array.from(F).sort(), th = ironed >= 1 ? -Infinity : sorted[Math.min(nb - 1, Math.floor((1 - ironed) * nb))];
    beads.forEach((k, m) => (T[k] = F[m] >= th ? 1 : 0));
    // heat spreads past the iron: the patch's outer beads are not quite flat, and the loose ones round it are softened
    // for a bead or three, less with every step (bead steps found breadth first from the other side)
    const nbrs = (i: number, j: number) => {
      const o = [
          [i - 1, j],
          [i + 1, j],
        ],
        sh = shiftOf(j) ? 1 : 0;
      for (const jj of [j - 1, j + 1]) {
        if (hex) o.push([i - 1 + sh, jj], [i + sh, jj]);
        else o.push([i, jj]);
      }
      return o;
    };
    const St = new Int16Array(n).fill(-1), q = new Int32Array(nb);
    let qh = 0, qt = 0;
    for (const k of beads) {
      const i = k % cols, j = (k / cols) | 0;
      for (const [a, c] of nbrs(i, j))
        if (a >= 0 && c >= 0 && a < cols && c < rows && K[c * cols + a] && T[c * cols + a] !== T[k]) {
          St[k] = 1;
          q[qt++] = k;
          break;
        }
    }
    while (qh < qt) {
      const k = q[qh++], i = k % cols, j = (k / cols) | 0;
      if (St[k] >= 4) continue;
      for (const [a, c] of nbrs(i, j)) {
        const m = c * cols + a;
        if (a >= 0 && c >= 0 && a < cols && c < rows && K[m] && St[m] < 0 && T[m] === T[k]) {
          St[m] = St[k] + 1;
          q[qt++] = m;
        }
      }
    }
    for (const k of beads) {
      const st = St[k], h = ghash(k % cols, (k / cols) | 0, seed * 3 + 1);
      if (st < 0 && T[k] < 0.5) continue;
      if (T[k] > 0.5) T[k] = st === 1 ? 0.68 + 0.24 * h : 0.88 + 0.12 * h; // even inside, a few holes not quite closed
      else T[k] = st === 1 ? (h < 0.62 ? 0.2 + 0.6 * h : 0) : st === 2 ? (h < 0.3 ? 0.08 + 0.5 * h : 0) : 0;
    }
  }
  const pegs = new Float32Array(n * 4), face = new Float32Array(n * 4);
  for (let k = 0; k < n; k++) {
    pegs.set([CR[k], CG[k], CB[k], K[k] ? T[k] : -1], k * 4);
    if (!K[k]) continue;
    const t = T[k], l = 0.2126 * CR[k] + 0.7152 * CG[k] + 0.0722 * CB[k], sat = 1 + 0.12 * t, fl = (1.04 + 0.03 * t) * (1 + (ghash(k, 7, seed) - 0.5) * 0.06 * t);
    face.set([(l + (CR[k] - l) * sat) * fl, (l + (CG[k] - l) * sat) * fl, (l + (CB[k] - l) * sat) * fl, 1], k * 4);
  }
  return { pegs, face };
}

const kept: Kept<{ pegs: Float32Array; face: Float32Array }> = new WeakMap();

const perler: Effect = {
  shaders: [BOARD],
  render(gpu, input) {
    const { width: W, height: H } = input.full, { values } = input, tone = steadyTone(input.tone);
    const L = layoutOf(W, H, num(values, "detail"), choice(values, "grid") === "hex", num(values, "border"));
    const { hex, rows, cols, rh, p, b } = L, pc = cols - 2 * b, pr = rows - 2 * b, sc = hex ? 2 : 1;
    // the picture: the frame narrowed to the beads' own shape, averaged per bead (hex: two half cells per bead)
    const af = W / H, ap = (pc * p) / (pr * rh), part = ap < af ? { x: (1 - ap / af) / 2, y: 0, w: ap / af, h: 1 } : { x: 0, y: (1 - af / ap) / 2, w: 1, h: af / ap };
    const grid = readGrid(gpu, windowOf(input.source, part), pc * sc, pr);
    const look: Iron = { ironed: num(values, "ironed"), iron: choice(values, "iron"), seed: input.seed, beads: choice(values, "beads") };
    const key = `${W}x${H}|${rows}|${hex}|${b}|${tone.contrast}|${tone.light}|${tone.invert}|${look.ironed}|${look.iron}|${look.seed}|${look.beads}`;
    const { pegs, face } = keptFor(kept, grid, key, () => pegsOf(liftOffGround(ownColours(grid, pc * sc, pr, tone), pc * sc, pr), L, look));
    const pt = gpu.uploadKept(cols, rows, "rgba32f", pegs), ft = gpu.uploadKept(cols, rows, "rgba32f", face), out = gpu.target(input.size.width, input.size.height);
    gpu.draw(BOARD, out, { u_pegs: pt, u_face: ft, u_full: [W, H], u_lay: [p, rh, L.ox], u_grid: [cols, rows, b, 0], u_hex: hex });
    gpu.release(pt, ft);
    return out;
  },
};

export default perler;
