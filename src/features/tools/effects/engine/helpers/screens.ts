import type { Rgb } from "../colour";
import type { Size } from "../effect";
import type { Gpu, Surface } from "../gpu/gpu";
import { bilinear, clamp01 } from "../grid";

// Print screens: dots on a turned lattice, each as large as the ink its place needs. Halftone prints one screen, Riso
// two and Newsprint four, each ink on its own screen at its own angle, a little off register. A plan is plain data,
// so the SVG export draws the very dots the picture shows (screenDots) and the pixels come from drawScreens. Ported
// from his `screen` and `DOT` (effects.js at dd71277).

/**
 * A round dot's radius, as a share of the screen's cell, for a share of ink: the area of a disc clipped to its cell,
 * inverted by table, so 50% grey really is half ink. 257 entries, read at the nearest.
 */
export const DOT: Float32Array = (() => {
  const N = 256;
  const area = (r: number) => {
    if (r <= 0.5) return Math.PI * r * r;
    if (r >= Math.SQRT1_2) return 1;
    const h = Math.sqrt(r * r - 0.25);
    return Math.PI * r * r - 4 * (r * r * Math.acos(0.5 / r) - 0.5 * h);
  };
  const t = new Float32Array(N + 1);
  for (let i = 0, r = 0; i <= N; i++) {
    const want = i / N;
    while (area(r) < want && r < Math.SQRT1_2) r += 0.0005;
    t[i] = r;
  }
  return t;
})();

/** A round dot's radius for a share of ink, as a share of its cell (DOT read at the nearest entry). */
export const dotRadius = (ink: number) => DOT[Math.floor(clamp01(ink) * 256 + 0.5)];

/** One ink's screen. */
export type Screen = {
  /** The ink each cell of the plan's grid needs, 0..1, rows top first. */
  readonly cov: Float32Array;
  /** The lattice's angle, in degrees. */
  readonly angle: number;
  /** How far the lattice is moved off register, in pixels of the full render. */
  readonly offset: readonly [number, number];
  readonly ink: Rgb;
};

export type ScreenPlan = {
  /** The grid every screen's `cov` is laid out on, over the full render. */
  readonly cols: number;
  readonly rows: number;
  /** The lattice's pitch, in pixels of the full render. */
  readonly cell: number;
  readonly shape: "round" | "square";
  readonly paper: Rgb;
  /** How each ink meets what is under it: laid over it, multiplied (inks on light paper) or screened (light on dark paper). */
  readonly blend: "over" | "multiply" | "screen";
  /** At most four, printed in order. */
  readonly screens: readonly Screen[];
  /** Dots in the picture's own colours (Halftone's Original): each cell's colour, RGBA bytes, in place of the ink. */
  readonly colours?: Uint8Array;
};

/**
 * A dot: its centre and radius in pixels of the full render (a square's radius is half its side, turned with its
 * screen), and its colour where the plan's dots take the picture's.
 */
export type Dot = { readonly x: number; readonly y: number; readonly r: number; readonly colour?: Rgb };

/** A screen's dots over the full render, as his `screen` lays them out; a place that needs under 2% ink has none. */
export function screenDots(plan: ScreenPlan, screen: Screen, full: Size): Dot[] {
  const { width: W, height: H } = full, s = plan.cell, a = (screen.angle * Math.PI) / 180, ca = Math.cos(a), sa = Math.sin(a);
  const sx = W / plan.cols, sy = H / plan.rows, [ox, oy] = screen.offset;
  const us = [0, W * ca, H * sa, W * ca + H * sa], vs = [0, -W * sa, H * ca, -W * sa + H * ca];
  const u0 = Math.floor(Math.min(...us) / s) - 1, u1 = Math.ceil(Math.max(...us) / s) + 1, v0 = Math.floor(Math.min(...vs) / s) - 1, v1 = Math.ceil(Math.max(...vs) / s) + 1;
  const dots: Dot[] = [];
  for (let j = v0; j <= v1; j++)
    for (let i = u0; i <= u1; i++) {
      const u = (i + 0.5) * s, v = (j + 0.5) * s, x = u * ca - v * sa + ox, y = u * sa + v * ca + oy;
      if (x < -s || y < -s || x > W + s || y > H + s) continue;
      const c = bilinear(screen.cov, plan.cols, plan.rows, x / sx, y / sy);
      if (c < 0.02) continue;
      const r = plan.shape === "square" ? (Math.sqrt(c) * s) / 2 : dotRadius(c) * s;
      if (!plan.colours) dots.push({ x, y, r });
      else {
        const k = (Math.min(plan.rows - 1, Math.max(0, Math.floor(y / sy))) * plan.cols + Math.min(plan.cols - 1, Math.max(0, Math.floor(x / sx)))) * 4;
        dots.push({ x, y, r, colour: [plan.colours[k], plan.colours[k + 1], plan.colours[k + 2]] });
      }
    }
  return dots;
}

const SCREENS = `
uniform sampler2D u_cov;
uniform sampler2D u_dot;
uniform int u_count;
uniform bool u_square;
uniform int u_blend;
uniform vec3 u_paper;
uniform vec3 u_ink[4];
uniform vec2 u_rot[4];
uniform vec2 u_off[4];
uniform vec2 u_full;
uniform float u_cell;
// A dot's share of one sample, d from the dot's centre to the sample (px: half a pixel of the full render, the edge's
// softness), as Halftone's dots: a square turned with its screen, or a disc with its edge placed to ink its true area.
float share(vec2 d, float r, float edge, float px, vec2 rot) {
  if (u_square) {
    vec2 q = vec2(d.x * rot.x + d.y * rot.y, -d.x * rot.y + d.y * rot.x);
    return clamp((r - abs(q.x)) / px + 0.5, 0.0, 1.0) * clamp((r - abs(q.y)) / px + 0.5, 0.0, 1.0);
  }
  return clamp(edge - length(d) / px + 0.5, 0.0, 1.0);
}
// One screen's ink over the four samples of this pixel: the dots of the 3 x 3 lattice cells round it, their shares
// added, to all of a sample at most (dots that meet close up with no seam). pick: which of the grid's channels.
vec4 inked(vec2 P, vec2 h, float px, vec2 rot, vec2 off, vec4 pick, vec2 cellSize) {
  float ca = rot.x, sa = rot.y, s = u_cell;
  vec2 Q = P - off;
  int i0 = int(floor((Q.x * ca + Q.y * sa) / s)), j0 = int(floor((-Q.x * sa + Q.y * ca) / s));
  vec4 covered = vec4(0.0);
  for (int dj = -1; dj <= 1; dj++) for (int di = -1; di <= 1; di++) {
    float cu = (float(i0 + di) + 0.5) * s, cv = (float(j0 + dj) + 0.5) * s;
    vec2 c = vec2(cu * ca - cv * sa, cu * sa + cv * ca) + off;
    if (c.x < -s || c.y < -s || c.x > u_full.x + s || c.y > u_full.y + s) continue;
    float ink = dot(bilin(u_cov, c / cellSize), pick);
    if (ink < 0.02) continue;
    float r = u_square ? sqrt(ink) * s / 2.0 : texelFetch(u_dot, ivec2(int(floor(clamp(ink, 0.0, 1.0) * 256.0 + 0.5)), 0), 0).r * s;
    float edge = discEdge(r / px);
    vec2 d = P - c;
    covered += vec4(share(d + vec2(-h.x, -h.y), r, edge, px, rot), share(d + vec2(h.x, -h.y), r, edge, px, rot), share(d + vec2(-h.x, h.y), r, edge, px, rot), share(d + vec2(h.x, h.y), r, edge, px, rot));
  }
  return min(covered, 1.0);
}
// An ink laid over the four samples' colours: over them, multiplied, or screened (light added on dark paper).
void lay(inout vec3 c0, inout vec3 c1, inout vec3 c2, inout vec3 c3, vec4 a, vec3 ink) {
  if (u_blend == 0) {
    c0 = mix(c0, ink, a.x);
    c1 = mix(c1, ink, a.y);
    c2 = mix(c2, ink, a.z);
    c3 = mix(c3, ink, a.w);
  } else if (u_blend == 2) {
    c0 = 1.0 - (1.0 - c0) * (1.0 - ink * a.x);
    c1 = 1.0 - (1.0 - c1) * (1.0 - ink * a.y);
    c2 = 1.0 - (1.0 - c2) * (1.0 - ink * a.z);
    c3 = 1.0 - (1.0 - c3) * (1.0 - ink * a.w);
  } else {
    c0 *= mix(vec3(1.0), ink, a.x);
    c1 *= mix(vec3(1.0), ink, a.y);
    c2 *= mix(vec3(1.0), ink, a.z);
    c3 *= mix(vec3(1.0), ink, a.w);
  }
}
void main() {
  // four samples a pixel of the full render, as Halftone's: see effects/halftone.ts
  vec2 k = u_full / u_size, P = gl_FragCoord.xy * k, h = 0.25 * k, cellSize = u_full / vec2(textureSize(u_cov, 0));
  float px = max(k.x, k.y) * 0.5;
  vec3 c0 = u_paper, c1 = u_paper, c2 = u_paper, c3 = u_paper;
  if (u_count > 0) lay(c0, c1, c2, c3, inked(P, h, px, u_rot[0], u_off[0], vec4(1.0, 0.0, 0.0, 0.0), cellSize), u_ink[0]);
  if (u_count > 1) lay(c0, c1, c2, c3, inked(P, h, px, u_rot[1], u_off[1], vec4(0.0, 1.0, 0.0, 0.0), cellSize), u_ink[1]);
  if (u_count > 2) lay(c0, c1, c2, c3, inked(P, h, px, u_rot[2], u_off[2], vec4(0.0, 0.0, 1.0, 0.0), cellSize), u_ink[2]);
  if (u_count > 3) lay(c0, c1, c2, c3, inked(P, h, px, u_rot[3], u_off[3], vec4(0.0, 0.0, 0.0, 1.0), cellSize), u_ink[3]);
  o_col = vec4((c0 + c1 + c2 + c3) / 4.0, 1.0);
}`;

const BLEND = { over: 0, multiply: 1, screen: 2 } as const;

/**
 * A plan's screens printed onto its paper, at `size` (the full render's layout made smaller for a draft). Dots in the
 * picture's own colours are Halftone's, which draws them itself.
 */
export function drawScreens(gpu: Gpu, plan: ScreenPlan, size: Size, full: Size): Surface {
  const { cols, rows, screens } = plan, n = cols * rows, packed = new Float32Array(n * 4);
  if (screens.length > 4 || plan.colours) throw new Error("drawScreens: four screens at most, in their inks");
  screens.forEach((s, c) => {
    for (let i = 0; i < n; i++) packed[i * 4 + c] = s.cov[i];
  });
  const cov = gpu.upload(cols, rows, "rgba32f", packed), dot = gpu.upload(DOT.length, 1, "r32f", DOT);
  const four = <T>(f: (s: Screen) => readonly T[], empty: readonly T[]) => [0, 1, 2, 3].flatMap((c) => (screens[c] ? f(screens[c]) : empty));
  const out = gpu.target(size.width, size.height);
  gpu.draw(SCREENS, out, {
    u_cov: cov,
    u_dot: dot,
    u_count: screens.length,
    u_square: plan.shape === "square",
    u_blend: BLEND[plan.blend],
    u_paper: plan.paper.map((v) => v / 255),
    u_ink: four((s) => s.ink.map((v) => v / 255), [0, 0, 0]),
    u_rot: four((s) => [Math.cos((s.angle * Math.PI) / 180), Math.sin((s.angle * Math.PI) / 180)], [1, 0]),
    u_off: four((s) => s.offset, [0, 0]),
    u_full: [full.width, full.height],
    u_cell: plan.cell,
  });
  gpu.release(cov, dot);
  return out;
}

export const SHADERS = [SCREENS];
