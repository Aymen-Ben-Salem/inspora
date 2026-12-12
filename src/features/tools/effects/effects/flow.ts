import { choice, type Effect, num } from "../engine/effect";
import { RenderError } from "../engine/errors";
import type { Gpu, Surface } from "../engine/gpu/gpu";
import { blur3 as blurGpu } from "../engine/gpu/passes";
import { blur, lightField, steadyTone, toned } from "../engine/grid";
import { averagedMain } from "../engine/helpers/averaged";
import { readGrid } from "../engine/helpers/read";
import { softened } from "../engine/helpers/soft";
import { TONED_SHADERS, tonedPicture } from "../engine/helpers/toned";
import { mulberry32, valueNoise } from "../engine/random";

// Flow: the picture poured into liquid. Marble traces every point back through a swirling, divergence-free field (the
// curl of a few octaves of noise), so colours stretch into veins without bunching; Melt slides each column down past a
// line by its own drip length, as paint runs; Comb pulls a row of tines through the bath in alternating directions
// (Jaffer's marbling tine). Swirl is the picture as the dye in a real 2D fluid, stirred by a few eddies and finger
// pushes, shaded as a height field so every fold gets its dark seam (Relief). Ported from his `flowMap`, `drawFlow`,
// `swirlSim`, `swirlMap` and `drawSwirl` (effects.js at dd71277). Every kind is a map from each pixel back to where its
// colour came from, worked out on a coarse grid of nodes and read between them: Marble, Melt and Comb on the GPU,
// Swirl's fluid simulated on the CPU and every node traced back through it on the GPU. A node's place is kept in 16
// bits of two bytes, so a device's own float rounding barely moves it.

/** A place in the frame packed into two bytes: (v / 4L + 0.375) in 16 bits, L the frame's longer side, so places from -1.5L to 2.5L fit. */
const PACK = `
vec2 pack16(float v, float L) { float e = floor(clamp(v / (4.0 * L) + 0.375, 0.0, 1.0) * 65535.0 + 0.5); return vec2(floor(e / 256.0), mod(e, 256.0)) / 255.0; }
float unpack16(vec2 b, float L) { return (dot(floor(b * 255.0 + 0.5), vec2(256.0, 1.0)) / 65535.0 - 0.375) * 4.0 * L; }
// the map at node space g (a node's centre at i + 0.5), read between its nodes
vec2 mapAt(sampler2D m, vec2 g, float L) {
  ivec2 s = textureSize(m, 0);
  vec2 q = clamp(g - 0.5, vec2(0.0), vec2(s - 1));
  ivec2 a = ivec2(floor(q)), b = min(a + 1, s - 1);
  vec2 f = q - vec2(a);
  vec4 t00 = texelFetch(m, a, 0), t10 = texelFetch(m, ivec2(b.x, a.y), 0), t01 = texelFetch(m, ivec2(a.x, b.y), 0), t11 = texelFetch(m, b, 0);
  vec2 p00 = vec2(unpack16(t00.rg, L), unpack16(t00.ba, L)), p10 = vec2(unpack16(t10.rg, L), unpack16(t10.ba, L));
  vec2 p01 = vec2(unpack16(t01.rg, L), unpack16(t01.ba, L)), p11 = vec2(unpack16(t11.rg, L), unpack16(t11.ba, L));
  return mix(mix(p00, p10, f.x), mix(p01, p11, f.x), f.y);
}`;

const MAP = `
${PACK}
uniform sampler2D u_noise;
uniform sampler2D u_drips; // Melt: each column's drip length, pixels
uniform int u_mode; // 0 marble, 1 melt, 2 comb
uniform float u_q; // pixels between nodes
uniform float u_L;
uniform vec4 u_a; // marble: noise cells a pixel, the curl's step, a step's length, octaves; melt: the line; comb: cos, sin, the tines' spacing, the pull
uniform vec4 u_b; // the seed's offsets into the noise; comb: the hand's wobble
uniform vec2 u_mid; // the frame's middle
float fld(vec2 p) {
  float v = 0.0, a = 1.0, k = 1.0;
  for (int i = 0; i < 4; i++) {
    if (float(i) >= u_a.w) break;
    v += a * vnoise(u_noise, vec2(p.x * u_a.x * k + u_b.x + float(i) * 17.0, p.y * u_a.x * k + u_b.y + float(i) * 31.0));
    a *= 0.5;
    k *= 2.1;
  }
  return v;
}
void main() {
  vec2 node = floor(gl_FragCoord.xy), p = node * u_q;
  if (u_mode == 0) {
    float h = u_a.y * 0.02;
    for (int t = 0; t < 14; t++) { // backwards along the curl: (dpsi/dy, -dpsi/dx)
      float dx = fld(p + vec2(0.0, h)) - fld(p - vec2(0.0, h)), dy = -(fld(p + vec2(h, 0.0)) - fld(p - vec2(h, 0.0))), m = length(vec2(dx, dy));
      if (m == 0.0) m = 1.0;
      p -= vec2(dx, dy) / m * u_a.z * min(1.0, m * 20.0);
    }
  } else if (u_mode == 1) {
    float B = texelFetch(u_drips, ivec2(int(node.x), 0), 0).r, y0 = u_a.x;
    p.y -= p.y > y0 ? B * smoothstep(y0, y0 + B * 1.2 + u_q, p.y) : 0.0;
  } else {
    float ca = u_a.x, sa = u_a.y, lam = u_a.z, al = u_a.w;
    vec2 c = p - u_mid;
    float u = c.x * ca + c.y * sa, v = -c.x * sa + c.y * ca, uw = u + (vnoise(u_noise, vec2(v / lam + u_b.x, u / lam * 0.3 + u_b.y)) - 0.5) * u_b.z * 2.0; // u across the tines, v along them; a little hand wobble
    float k = floor(uw / lam), d0 = uw - k * lam, d1 = lam - d0, sg = mod(k, 2.0) != 0.0 ? -1.0 : 1.0;
    float vs = v - al * lam * (sg * lam / (d0 + lam) - sg * lam / (d1 + lam)) * 0.5; // the two nearest tines, pulling opposite ways
    p = u_mid + vec2(u * ca - vs * sa, u * sa + vs * ca);
  }
  o_col = vec4(pack16(p.x, u_L), pack16(p.y, u_L));
}`;

const WARP = `
${PACK}
uniform sampler2D u_map;
uniform sampler2D u_pic;
uniform vec2 u_full;
uniform float u_q;
uniform float u_L;
vec3 warp(vec2 at) {
  vec2 s = mapAt(u_map, (at + 0.5) / u_q + 0.5, u_L);
  return texture(u_pic, s / u_full).rgb;
}
${averagedMain("warp")}`;

// Swirl's shading, node by node: how far the dye was stretched (the back map's Jacobian), and the dye's thickness
const STRETCH = `
${PACK}
uniform sampler2D u_map;
uniform sampler2D u_fine; // the picture softened a little
uniform sampler2D u_soft; // and a lot, for dye stretched thin
uniform vec2 u_full;
uniform float u_q;
uniform float u_L;
vec2 node(ivec2 k) { vec4 t = texelFetch(u_map, k, 0); return vec2(unpack16(t.rg, u_L), unpack16(t.ba, u_L)); }
void main() {
  ivec2 k = ivec2(gl_FragCoord.xy), s = textureSize(u_map, 0);
  ivec2 l = ivec2(max(k.x - 1, 0), k.y), r = ivec2(min(k.x + 1, s.x - 1), k.y), u = ivec2(k.x, max(k.y - 1, 0)), d = ivec2(k.x, min(k.y + 1, s.y - 1));
  vec2 ml = node(l), mr = node(r), mu = node(u), md = node(d), mk = node(k);
  float sx = u_q * float(r.x - l.x), sy = u_q * float(d.y - u.y);
  float a = (mr.x - ml.x) / sx, b = (md.x - mu.x) / sy, c = (mr.y - ml.y) / sx, dd = (md.y - mu.y) / sy, F = (a * a + b * b + c * c + dd * dd) / 2.0, det = abs(a * dd - b * c);
  float sg = sqrt(F + sqrt(max(0.0, F * F - det * det))), t = smoothstep(1.6, 7.0, sg); // the larger singular value
  vec2 uv = clamp(mk - 0.5, vec2(0.0), u_full - 1.0) + 0.5;
  float L = mix(dot(texture(u_fine, uv / u_full).rgb, LUMA), dot(texture(u_soft, uv / u_full).rgb, LUMA), t);
  o_col = vec4(t, (0.06 + 0.94 * L) / (1.0 + 0.22 * max(0.0, sg - 1.3)), 0.0, 1.0); // dye stretched into a thin sheet runs thin
}`;

const RELIEF = `
uniform sampler2D u_h; // the stretch, and the dye's height, softened a little
uniform sampler2D u_w; // its height softened a lot: what lies in a hollow
uniform float u_kb;
uniform float u_dep;
float hAt(ivec2 k) { return texelFetch(u_h, clamp(k, ivec2(0), textureSize(u_h, 0) - 1), 0).g; }
void main() {
  ivec2 k = ivec2(gl_FragCoord.xy);
  vec4 c = texelFetch(u_h, k, 0);
  float Hh = c.g, hx = (hAt(k + ivec2(1, 0)) - hAt(k - ivec2(1, 0))) * 0.5 * u_kb, hy = (hAt(k + ivec2(0, 1)) - hAt(k - ivec2(0, 1))) * 0.5 * u_kb;
  vec3 n = normalize(vec3(-hx, -hy, 1.0)), L = normalize(vec3(-0.35, -0.75, 0.56)), Hv = normalize(L + vec3(0.0, 0.0, 1.0));
  float diff = min(1.5, max(0.0, dot(n, L)) / L.z), cav = max(0.0, texelFetch(u_w, k, 0).g - Hh), sh = max(0.0, dot(n, Hv));
  float shade = 1.0 - u_dep + u_dep * (0.15 + 0.85 * diff) * max(0.03, 1.0 - cav * 9.0) * (0.7 + 0.5 * Hh);
  float spec = u_dep * 0.3 * pow(sh, 30.0) * smoothstep(0.1, 0.5, Hh), al = 1.0 - u_dep * (1.0 - smoothstep(0.04, 0.5, Hh));
  o_col = vec4(c.r, shade * 0.5, spec, al);
}`;

const SWIRL = `
${PACK}
uniform sampler2D u_map;
uniform sampler2D u_relief; // the stretch, the shade (halved), the sheen, the dye's cover
uniform sampler2D u_fine;
uniform sampler2D u_soft;
uniform vec3 u_paper;
uniform vec2 u_full;
uniform float u_q;
uniform float u_L;
vec3 swirl(vec2 at) {
  vec2 g = (at + 0.5) / u_q + 0.5, s = clamp(mapAt(u_map, g, u_L) - 0.5, vec2(0.0), u_full - 1.0) + 0.5;
  vec4 r = bilin(u_relief, g);
  vec3 val = mix(texture(u_fine, s / u_full).rgb, texture(u_soft, s / u_full).rgb, r.x) * r.y * 2.0 + r.z;
  return clamp(u_paper + (val - u_paper) * r.w, 0.0, 1.0);
}
${averagedMain("swirl")}`;

// Swirl's map (his `swirlMap`): each node traced back through every step of the fluid to where its dye began, by the
// midpoint rule in each step's sub-steps, then back to frame pixels (dye from the margin is the picture mirrored)
const TRACE = `
${PACK}
uniform sampler2D u_steps; // every step's velocity, cells a step: two steps a texel (rg the even, ba the odd), a pair a tile of C × R
uniform sampler2D u_subs; // each step's sub-steps
uniform int u_T; // the steps traced back through
uniform ivec4 u_grid; // C, R, the tiles a row of the atlas, 0
uniform vec4 u_frame; // pixels between nodes, the margin, a cell's size, the frame's longer side
uniform vec2 u_full;
// the velocity at cell space p (inside the grid) of the step whose tile starts at o; odd picks its half of the texel
vec2 vel(ivec2 o, float odd, vec2 p) {
  ivec2 a = ivec2(p);
  vec2 f = p - vec2(a);
  vec4 s00 = texelFetch(u_steps, o + a, 0), s10 = texelFetch(u_steps, o + a + ivec2(1, 0), 0), s01 = texelFetch(u_steps, o + a + ivec2(0, 1), 0), s11 = texelFetch(u_steps, o + a + ivec2(1, 1), 0);
  return mix(s00.rg, s00.ba, odd) * ((1.0 - f.x) * (1.0 - f.y)) + mix(s10.rg, s10.ba, odd) * (f.x * (1.0 - f.y)) + mix(s01.rg, s01.ba, odd) * ((1.0 - f.x) * f.y) + mix(s11.rg, s11.ba, odd) * (f.x * f.y);
}
float mirrored(float v, float W) { return v < 0.0 ? -v : v > W ? 2.0 * W - v : v; }
void main() {
  vec2 x = (floor(gl_FragCoord.xy) * u_frame.x + u_frame.y) / u_frame.z - 0.5; // in cell units, centred
  vec2 top = vec2(u_grid.xy) - 1.001, edge = vec2(u_grid.xy) - 0.5;
  for (int t = u_T - 1; t >= 0; t--) {
    int tile = t >> 1, m = int(texelFetch(u_subs, ivec2(t, 0), 0).r + 0.5);
    ivec2 o = ivec2(tile % u_grid.z, tile / u_grid.z) * u_grid.xy;
    float odd = float(t & 1), h = 1.0 / float(m);
    for (int z = 0; z < m; z++) {
      vec2 mid = x - 0.5 * h * vel(o, odd, clamp(x, vec2(0.0), top));
      x = clamp(x - h * vel(o, odd, clamp(mid, vec2(0.0), top)), vec2(-0.5), edge);
    }
  }
  vec2 f = (x + 0.5) * u_frame.z - u_frame.y; // back to frame pixels
  o_col = vec4(pack16(mirrored(f.x, u_full.x), u_frame.w), pack16(mirrored(f.y, u_full.y), u_frame.w));
}`;
type Look = { readonly kind: string; readonly amount: number; readonly scale: number; readonly detail: number; readonly at: number; readonly angle: number; readonly seed: number };

/** Melt's drips: how far each column of nodes slides down past the line, pixels (his `flowMap`, Melt). */
export function dripsOf(T: Float32Array, cols: number, W: number, H: number, q: number, gw: number, look: Look): Float32Array {
  const r = mulberry32(look.seed * 43 + 17), ox = r() * 100, oy = r() * 100, rowsT = T.length / cols, rowT = Math.min(rowsT - 1, Math.max(0, Math.round(look.at * rowsT)));
  const L = new Float32Array(gw), K = Math.round(8 + 50 * look.detail), lt = (px: number) => T[rowT * cols + Math.min(cols - 1, Math.max(0, Math.floor((px / W) * cols)))];
  for (let i = 0; i < gw; i++) L[i] = look.amount * H * 0.05 * valueNoise((i * q * 6) / W + ox, oy); // the whole edge sags a little
  for (let d = 0; d < K; d++) {
    // each drip: a round-ended run, its length from the seed and the light at the line
    const xc = r() * W, w = H * (0.006 + 0.03 * r() ** 2) * (0.4 + 1.2 * look.scale), l = look.amount * H * (0.12 + 0.75 * r() ** 1.5) * (0.45 + 0.55 * lt(xc));
    for (let i = Math.max(0, Math.floor((xc - w) / q)); i <= Math.min(gw - 1, Math.ceil((xc + w) / q)); i++) {
      const t = (i * q - xc) / w;
      if (t * t < 1) L[i] = Math.max(L[i], l * Math.sqrt(1 - t * t) ** 0.5);
    }
  }
  return blur(L, gw, 1, 1);
}

/**
 * Swirl's fluid: the velocity of every step so far, cells a step, on a grid running a margin past the frame (his
 * `swirlSim`). In cells it is the same for every frame of one shape, so frames of other sizes share it; its `cs` is the
 * cell's size for the frame it was first made for, so a map works out its own.
 */
type Sim = { C: number; R: number; cs: number; steps: Float32Array[]; subs: number[]; u: Float32Array; v: Float32Array; u2: Float32Array; v2: Float32Array; w: Float32Array; p: Float32Array; dv: Float32Array; pushes: Push[]; eps: number };
type Push = { x: number; y: number; dx: number; dy: number; rad: number; sp: number; t: number };
const sims = new Map<string, Sim>();

export function swirlSim(look: Look, W: number, H: number, T: number): Sim {
  const R = 100, cs = (H * 1.4) / R, C = Math.max(8, Math.round((W + H * 0.4) / cs)), n = C * R, key = [look.seed, look.scale, look.detail, C].join("|");
  let e = sims.get(key);
  if (!e) {
    const r = mulberry32(look.seed * 131 + 7), u = new Float32Array(n), v = new Float32Array(n), V = 2 + Math.round(r() * 2), K = 1 + Math.round(look.detail * 4), pushes: Push[] = [], pad = (H * 0.2) / cs, fw = W / cs, fh = H / cs;
    const strat = (m: number) => {
      // m jittered spots inside the frame, one to a patch, so the whole picture turns
      const gx = Math.max(1, Math.round(Math.sqrt((m * fw) / fh))), gy = Math.ceil(m / gx), cells = Array.from({ length: gx * gy }, (_, i) => i);
      for (let i = cells.length - 1; i > 0; i--) {
        const j = Math.floor(r() * (i + 1));
        [cells[i], cells[j]] = [cells[j], cells[i]];
      }
      return cells.slice(0, m).map((c) => [pad + (fw * ((c % gx) + 0.2 + 0.6 * r())) / gx, pad + (fh * (Math.floor(c / gx) + 0.2 + 0.6 * r())) / gy]);
    };
    const core = fh * (0.1 + 0.2 * look.scale), sg0 = r() < 0.5 ? -1 : 1;
    strat(V).forEach(([cx, cy], k) => {
      // the big eddies (Lamb-Oseen, a small core and 1/r outside), turning alternate ways
      const a = core * (0.55 + 0.25 * r()), G = (k % 2 ? -sg0 : sg0) * 1.5 * core * (0.8 + 0.4 * r());
      for (let j = 0; j < R; j++)
        for (let i = 0; i < C; i++) {
          const dx = i + 0.5 - cx, dy = j + 0.5 - cy, d2 = dx * dx + dy * dy + 1e-3, f = (G * (1 - Math.exp(-d2 / (a * a)))) / d2;
          u[j * C + i] -= dy * f;
          v[j * C + i] += dx * f;
        }
    });
    strat(K).forEach(([x, y], k) => {
      // finger pushes, a little later: where, which way, how wide, when
      const a = r() * Math.PI * 2;
      pushes.push({ x, y, dx: Math.cos(a), dy: Math.sin(a), rad: core * (0.45 + 0.3 * r()), sp: 0.9 + 0.5 * r(), t: 6 + Math.round((k * 30) / K + r() * 6) });
    });
    e = { C, R, cs, steps: [], subs: [], u, v, u2: new Float32Array(n), v2: new Float32Array(n), w: new Float32Array(n), p: new Float32Array(n), dv: new Float32Array(n), pushes, eps: 0.02 + 0.08 * look.detail };
    sims.set(key, e);
    if (sims.size > 2) sims.delete(sims.keys().next().value!);
  }
  const { u, v, u2, v2, w, p, dv, pushes, eps } = e, C1 = C - 1.001, R1 = R - 1.001;
  while (e.steps.length < T) {
    const t = e.steps.length;
    for (const f of pushes)
      if (t >= f.t && t < f.t + 5) {
        // a push is a short drag: the splat slides along its own direction
        const cx = f.x + f.dx * f.rad * 0.6 * (t - f.t), cy = f.y + f.dy * f.rad * 0.6 * (t - f.t), r2 = f.rad * f.rad, ext = f.rad * 3;
        for (let j = Math.max(0, Math.floor(cy - ext)); j < Math.min(R, Math.ceil(cy + ext)); j++)
          for (let i = Math.max(0, Math.floor(cx - ext)); i < Math.min(C, Math.ceil(cx + ext)); i++) {
            const g = Math.exp(-((i + 0.5 - cx) ** 2 + (j + 0.5 - cy) ** 2) / r2) * f.sp * 0.35;
            u[j * C + i] += f.dx * g;
            v[j * C + i] += f.dy * g;
          }
      }
    for (let j = 0, k = 0; j < R; j++)
      for (let i = 0; i < C; i++, k++) {
        // advect the velocity by itself
        let x = i - u[k], y = j - v[k];
        x = x < 0 ? 0 : x > C1 ? C1 : x;
        y = y < 0 ? 0 : y > R1 ? R1 : y;
        const i0 = x | 0, j0 = y | 0, fx = x - i0, fy = y - j0, m = j0 * C + i0, a = (1 - fx) * (1 - fy), b = fx * (1 - fy), c = (1 - fx) * fy, d = fx * fy;
        u2[k] = (u[m] * a + u[m + 1] * b + u[m + C] * c + u[m + C + 1] * d) * 0.996;
        v2[k] = (v[m] * a + v[m + 1] * b + v[m + C] * c + v[m + C + 1] * d) * 0.996;
      }
    u.set(u2);
    v.set(v2);
    for (let j = 0, k = 0; j < R; j++)
      for (let i = 0; i < C; i++, k++) {
        const l = i > 0 ? k - 1 : k, rr = i < C - 1 ? k + 1 : k, d = j > 0 ? k - C : k, b = j < R - 1 ? k + C : k;
        w[k] = 0.5 * (v[rr] - v[l] - u[b] + u[d]);
      }
    for (let j = 1; j < R - 1; j++)
      for (let i = 1; i < C - 1; i++) {
        // vorticity confinement: spin the small curls back up
        const k = j * C + i, gx = 0.5 * (Math.abs(w[k + 1]) - Math.abs(w[k - 1])), gy = 0.5 * (Math.abs(w[k + C]) - Math.abs(w[k - C])), m = Math.hypot(gx, gy) + 1e-5;
        u[k] += eps * (gy / m) * w[k];
        v[k] -= eps * (gx / m) * w[k];
      }
    for (let j = 0; j < R; j++) {
      u[j * C] = 0;
      u[j * C + C - 1] = 0;
    }
    for (let i = 0; i < C; i++) {
      v[i] = 0;
      v[(R - 1) * C + i] = 0;
    } // walls
    for (let j = 0, k = 0; j < R; j++)
      for (let i = 0; i < C; i++, k++) {
        const l = i > 0 ? u[k - 1] : -u[k], rr = i < C - 1 ? u[k + 1] : -u[k], d = j > 0 ? v[k - C] : -v[k], b = j < R - 1 ? v[k + C] : -v[k];
        dv[k] = 0.5 * (rr - l + b - d);
        p[k] *= 0.8;
      }
    // Gauss-Seidel: Jacobi in place, converges faster; a cell on the grid's edge reads itself past it. Inside, its other
    // three neighbours are summed first, so each cell waits on the one before it for a single addition. Summed in
    // doubles, float32 values come out the same in either order unless their sizes lie very far apart (checked to the bit)
    const edge = (i: number, j: number, k: number) => {
      p[k] = 0.25 * ((i > 0 ? p[k - 1] : p[k]) + (i < C - 1 ? p[k + 1] : p[k]) + (j > 0 ? p[k - C] : p[k]) + (j < R - 1 ? p[k + C] : p[k]) - dv[k]);
    };
    for (let it = 0; it < 24; it++)
      for (let j = 0, k = 0; j < R; j++) {
        if (j === 0 || j === R - 1 || C < 3) {
          for (let i = 0; i < C; i++, k++) edge(i, j, k);
          continue;
        }
        edge(0, j, k++);
        let left = p[k - 1];
        for (const e = k + C - 2; k < e; k++) p[k] = left = Math.fround(0.25 * (left + (p[k + 1] + p[k - C] + p[k + C] - dv[k])));
        edge(C - 1, j, k++);
      }
    let vm = 0;
    for (let j = 0, k = 0; j < R; j++)
      for (let i = 0; i < C; i++, k++) {
        u[k] -= 0.5 * ((i < C - 1 ? p[k + 1] : p[k]) - (i > 0 ? p[k - 1] : p[k]));
        v[k] -= 0.5 * ((j < R - 1 ? p[k + C] : p[k]) - (j > 0 ? p[k - C] : p[k]));
        vm = Math.max(vm, u[k] * u[k] + v[k] * v[k]);
      }
    const st = new Float32Array(n * 2); // interleaved: one set of weights reads both
    for (let k = 0; k < n; k++) {
      st[k * 2] = u[k];
      st[k * 2 + 1] = v[k];
    }
    e.steps.push(st);
    e.subs.push(Math.max(1, Math.ceil(Math.sqrt(vm) / 1.8))); // the dye moves at most 1.8 cells per sub-step
  }
  return e;
}

/**
 * The fluid's steps for the GPU to trace through: every step's velocity in a float atlas, two steps a texel (rg the
 * even, ba the odd), each pair a tile of C × R, `across` tiles a row; and each step's sub-steps. Laid again only when
 * the simulation has run on.
 */
type Atlas = { readonly data: Float32Array; readonly aw: number; readonly ah: number; readonly across: number; readonly subs: Float32Array; readonly steps: number };
const atlases = new WeakMap<Sim, Atlas>();

export function atlasOf(S: Sim, maxSide: number): Atlas {
  const found = atlases.get(S);
  if (found?.steps === S.steps.length) return found;
  const { C, R } = S, T = S.steps.length, pairs = Math.max(1, Math.ceil(T / 2)), across = Math.max(1, Math.min(pairs, Math.floor(maxSide / C))), down = Math.ceil(pairs / across);
  if (C > maxSide || down * R > maxSide) throw new RenderError("This picture is too long and thin for this device to draw Swirl. Try another kind or crop it.");
  const aw = across * C, ah = down * R, data = new Float32Array(aw * ah * 4), subs = new Float32Array(Math.max(1, T));
  for (let t = 0; t < T; t++) {
    const st = S.steps[t], tile = t >> 1, ox = (tile % across) * C, oy = Math.floor(tile / across) * R, half = (t & 1) * 2;
    for (let j = 0, k = 0; j < R; j++)
      for (let i = 0, o = ((oy + j) * aw + ox) * 4 + half; i < C; i++, k += 2, o += 4) {
        data[o] = st[k];
        data[o + 1] = st[k + 1];
      }
    subs[t] = S.subs[t];
  }
  const atlas = { data, aw, ah, across, subs, steps: T };
  atlases.set(S, atlas);
  return atlas;
}

function swirl(gpu: Gpu, input: Parameters<Effect["render"]>[1], look: Look): Surface {
  const { width: W, height: H } = input.full, L = Math.max(W, H), dep = num(input.values, "depth");
  const T = Math.round(look.amount * 100), S = swirlSim(look, W, H, T), atlas = atlasOf(S, gpu.facts.maxTexture);
  const q = Math.max(2, H / 200), gw = Math.ceil(W / q) + 2, gh = Math.ceil(H / q) + 2;
  // the map, kept while the fluid and Amount stay: a Depth drag only shades it again
  const map = gpu.kept(atlas, `${T}|${W}x${H}`, () => {
    const steps = gpu.uploadKept(atlas.aw, atlas.ah, "rgba32f", atlas.data), subs = gpu.uploadKept(atlas.subs.length, 1, "r32f", atlas.subs), m = gpu.target(gw, gh);
    gpu.draw(TRACE, m, { u_steps: steps, u_subs: subs, u_T: T, u_grid: [S.C, S.R, atlas.across, 0], u_frame: [q, H * 0.2, (H * 1.4) / S.R, L], u_full: [W, H] });
    gpu.release(steps, subs);
    return m;
  });
  const fine = softened(gpu, input, Math.max(1, H / 320)), soft = softened(gpu, input, H / 45), fmt = gpu.float === "rgba8" ? "rgba8" : "rgba16f";
  const stretch = gpu.target(gw, gh, fmt);
  gpu.draw(STRETCH, stretch, { u_map: map, u_fine: fine, u_soft: soft, u_full: [W, H], u_q: q, u_L: L });
  const r1 = Math.max(1, Math.round((H * 0.009) / q)), r2 = Math.max(2, Math.round((H * 0.03) / q)), hh = blurGpu(gpu, stretch, [0, r1, 0, 0]), hw = blurGpu(gpu, hh, [0, r2, 0, 0]);
  gpu.release(stretch);
  const relief = gpu.target(gw, gh, fmt);
  gpu.draw(RELIEF, relief, { u_h: hh, u_w: hw, u_kb: (0.02 * H) / q, u_dep: dep });
  gpu.release(hh, hw);
  const out = gpu.target(input.size.width, input.size.height);
  gpu.draw(SWIRL, out, { u_map: map, u_relief: relief, u_fine: fine, u_soft: soft, u_paper: input.colours.paper.map((v) => v / 255), u_full: [W, H], u_q: q, u_L: L });
  gpu.release(map, relief, fine, soft);
  return out;
}

const flow: Effect = {
  shaders: [...TONED_SHADERS, MAP, WARP, STRETCH, RELIEF, SWIRL, TRACE],
  render(gpu, input) {
    const { width: W, height: H } = input.full, { values } = input, L = Math.max(W, H);
    const look: Look = { kind: choice(values, "kind"), amount: num(values, "amount"), scale: num(values, "scale"), detail: num(values, "detail"), at: num(values, "at"), angle: num(values, "angle"), seed: input.seed };
    if (look.kind === "swirl") return swirl(gpu, input, look);
    const q = Math.max(2, Math.round(H / 270)), gw = Math.ceil(W / q) + 2, gh = Math.ceil(H / q) + 2, r = mulberry32(look.seed * 43 + 17), ox = r() * 100, oy = r() * 100;
    let a = [0, 0, 0, 0], b = [ox, oy, 0, 0], drips = null;
    if (look.kind === "melt") {
      const cols = Math.min(gw, 400), rows = Math.max(8, Math.round((cols * H) / W)), tone = steadyTone(input.tone);
      const T = toned(lightField(readGrid(gpu, input.source, cols, rows), cols, rows), tone.contrast, tone.light);
      drips = gpu.upload(gw, 1, "r32f", dripsOf(T, cols, W, H, q, gw, look));
      a = [look.at * H, 0, 0, 0];
    } else if (look.kind === "comb") {
      const ang = (look.angle * Math.PI) / 180, lam = H * (0.04 + 0.16 * look.scale);
      a = [Math.cos(ang), Math.sin(ang), lam, look.amount * 2.2];
      b = [ox, oy, look.detail * lam * 0.6, 0];
    } else {
      const f = (0.8 + 4 * (1 - look.scale)) / H; // noise cells a pixel
      a = [f, 0.5 / f, (look.amount * H * 0.5) / 14, 1 + Math.round(look.detail * 3)];
    }
    const map = gpu.target(gw, gh);
    gpu.draw(MAP, map, { u_noise: gpu.noise, u_drips: drips ?? gpu.noise, u_mode: look.kind === "melt" ? 1 : look.kind === "comb" ? 2 : 0, u_q: q, u_L: L, u_a: a, u_b: b, u_mid: [W / 2, H / 2] });
    gpu.release(drips);
    const pic = tonedPicture(gpu, input), out = gpu.target(input.size.width, input.size.height);
    gpu.draw(WARP, out, { u_map: map, u_pic: pic, u_full: [W, H], u_q: q, u_L: L });
    gpu.release(map, pic);
    return out;
  },
};

export default flow;
