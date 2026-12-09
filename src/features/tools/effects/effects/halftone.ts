import { lightMarks, lum } from "../engine/colour";
import { choice, type Effect, type EffectInput, num } from "../engine/effect";
import type { Gpu } from "../engine/gpu/gpu";
import { coverage } from "../engine/grid";
import { fieldOf, readGrid } from "../engine/helpers/read";
import { DOT, type ScreenPlan } from "../engine/helpers/screens";

// Halftone: a print screen of dots at an angle, each as large as the ink its place needs, round or square, in the
// ink or in the picture's own colours. Ported from his `halftone`, `screen` and `DOT` (effects.js at dd71277). Its
// plan (halftonePlan) is the SVG export's too: engine/helpers/screens.ts screenDots lists the dots it draws.

/**
 * The picture's colour in a cell for a dot in Original colours: a touch deeper on light paper so pale colours still
 * read, brighter and a little more saturated on dark paper, where they glow; then rounded to 32 steps a channel.
 */
export function dotColour(r: number, g: number, b: number, darkPaper: boolean): [number, number, number] {
  let c = [r, g, b];
  if (!darkPaper) c = c.map((v) => v * 0.82);
  else {
    const m = (r + g + b) / 3;
    c = c.map((v) => Math.min(255, (m + (v - m) * 1.35) * 1.12 + 10));
  }
  return c.map((v) => Math.min(255, Math.round(v / 8) * 8)) as [number, number, number];
}

const HALFTONE = `
uniform sampler2D u_cov;
uniform sampler2D u_colour;
uniform sampler2D u_dot;
uniform bool u_original;
uniform bool u_square;
uniform vec3 u_ink;
uniform vec3 u_paper;
uniform vec2 u_full;
uniform float u_cell;
uniform vec2 u_rot;
// A dot's share of one sample, d from the dot's centre to the sample: added to what the sample has, and its colour
// the sample's when the sample lies deepest in it (the nearest dot where two overlap alike).
void cover(vec2 d, float r, float edge, float px, vec3 own, inout float covered, inout float best, inout float nearest, inout vec3 colour) {
  float a;
  if (u_square) {
    vec2 q = vec2(d.x * u_rot.x + d.y * u_rot.y, -d.x * u_rot.y + d.y * u_rot.x);
    a = clamp((r - abs(q.x)) / px + 0.5, 0.0, 1.0) * clamp((r - abs(q.y)) / px + 0.5, 0.0, 1.0);
  } else a = clamp(edge - length(d) / px + 0.5, 0.0, 1.0);
  if (a <= 0.0) return;
  float dist = length(d);
  if (a > best + 1e-4 || (a > best - 1e-4 && dist < nearest)) {
    colour = own;
    nearest = dist;
  }
  best = max(best, a);
  covered += a;
}
void main() {
  vec2 k = u_full / u_size, P = gl_FragCoord.xy * k;
  ivec2 grid = textureSize(u_cov, 0);
  vec2 cellSize = u_full / vec2(grid);
  // Four samples a pixel, each with an edge half a pixel soft, as his canvas fills the dots as shapes: the dots' shares
  // of a sample add up, to all of it at most, so dots that nearly touch keep their ink and dots that meet close up with
  // no seam. (The largest share alone, one sample a pixel, left a speck of paper where round dots or the corners of
  // squares meet: each covers only part of that point.) The samples are a vec4's four parts and four colours, not
  // arrays: Chrome's Direct3D 11 compiler (Windows) took about 3 s to build this with arrays indexed in the loops.
  float ca = u_rot.x, sa = u_rot.y, s = u_cell, px = max(k.x, k.y) * 0.5;
  vec2 h = 0.25 * k;
  vec4 covered = vec4(0.0), best = vec4(0.0), nearest = vec4(1e9);
  vec3 c0 = u_ink, c1 = u_ink, c2 = u_ink, c3 = u_ink;
  // the screen: a lattice of cells s across, turned by the angle about the frame's top left corner
  int i0 = int(floor((P.x * ca + P.y * sa) / s)), j0 = int(floor((-P.x * sa + P.y * ca) / s));
  for (int dj = -1; dj <= 1; dj++) for (int di = -1; di <= 1; di++) {
    float cu = (float(i0 + di) + 0.5) * s, cv = (float(j0 + dj) + 0.5) * s;
    vec2 c = vec2(cu * ca - cv * sa, cu * sa + cv * ca);
    if (c.x < -s || c.y < -s || c.x > u_full.x + s || c.y > u_full.y + s) continue;
    float ink = bilin(u_cov, c / cellSize).r;
    if (ink < 0.02) continue;
    // a square turned with the screen, its side the square root of the ink; a round dot as large as its ink needs,
    // its soft edge placed to ink its true area
    float r = u_square ? sqrt(ink) * s / 2.0 : texelFetch(u_dot, ivec2(int(floor(clamp(ink, 0.0, 1.0) * 256.0 + 0.5)), 0), 0).r * s;
    float edge = discEdge(r / px);
    vec3 own = u_original ? texelFetch(u_colour, clamp(ivec2(floor(c / cellSize)), ivec2(0), grid - 1), 0).rgb : u_ink;
    vec2 d = P - c;
    cover(d + vec2(-h.x, -h.y), r, edge, px, own, covered.x, best.x, nearest.x, c0);
    cover(d + vec2(h.x, -h.y), r, edge, px, own, covered.y, best.y, nearest.y, c1);
    cover(d + vec2(-h.x, h.y), r, edge, px, own, covered.z, best.z, nearest.z, c2);
    cover(d + vec2(h.x, h.y), r, edge, px, own, covered.w, best.w, nearest.w, c3);
  }
  vec4 a = min(covered, 1.0);
  o_col = vec4((mix(u_paper, c0, a.x) + mix(u_paper, c1, a.y) + mix(u_paper, c2, a.z) + mix(u_paper, c3, a.w)) / 4.0, 1.0);
}`;

/** Halftone's screen over the full render: its grid, its one screen at the Angle, and each cell's colour for Original. */
export function halftonePlan(gpu: Gpu, input: Pick<EffectInput, "source" | "full" | "values" | "colours" | "tone">): ScreenPlan {
  const { width: W, height: H } = input.full, { values, colours, tone } = input;
  const rows = Math.max(8, Math.round(num(values, "detail"))), cell = H / rows, cols = Math.max(8, Math.round(W / cell));
  const grid = readGrid(gpu, input.source, cols, rows);
  const cov = coverage(fieldOf(grid, cols, rows), tone.contrast, tone.light, lightMarks(colours, tone.invert));
  let cellColours: Uint8Array | undefined;
  if (colours.original) {
    const dark = lum(colours.paper) < 0.4;
    cellColours = new Uint8Array(cols * rows * 4);
    for (let k = 0; k < cols * rows; k++) {
      cellColours.set(dotColour(grid[k * 4], grid[k * 4 + 1], grid[k * 4 + 2], dark), k * 4);
      cellColours[k * 4 + 3] = 255;
    }
  }
  return {
    cols,
    rows,
    cell,
    shape: choice(values, "shape") === "square" ? "square" : "round",
    paper: colours.paper,
    blend: "over",
    screens: [{ cov, angle: num(values, "angle"), offset: [0, 0], ink: colours.ink }],
    colours: cellColours,
  };
}

const halftone: Effect = {
  shaders: [HALFTONE],
  render(gpu, input) {
    const { width: W, height: H } = input.full, plan = halftonePlan(gpu, input), [screen] = plan.screens;
    const covTex = gpu.upload(plan.cols, plan.rows, "r32f", screen.cov);
    const dot = gpu.upload(DOT.length, 1, "r32f", DOT);
    const colourTex = plan.colours ? gpu.upload(plan.cols, plan.rows, "rgba8", plan.colours) : null;
    const angle = (screen.angle * Math.PI) / 180;
    const out = gpu.target(input.size.width, input.size.height);
    gpu.draw(HALFTONE, out, {
      u_cov: covTex,
      u_colour: colourTex ?? covTex,
      u_dot: dot,
      u_original: Boolean(plan.colours),
      u_square: plan.shape === "square",
      u_ink: screen.ink.map((v) => v / 255),
      u_paper: plan.paper.map((v) => v / 255),
      u_full: [W, H],
      u_cell: plan.cell,
      u_rot: [Math.cos(angle), Math.sin(angle)],
    });
    gpu.release(covTex, dot, colourTex);
    return out;
  },
};

export default halftone;
