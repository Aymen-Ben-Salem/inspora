import { lightMarks, lum } from "../engine/colour";
import { choice, type Effect, num } from "../engine/effect";
import { coverage } from "../engine/grid";
import { fieldOf, readGrid } from "../engine/helpers/read";

// Halftone: a print screen of dots at an angle, each as large as the ink its place needs, round or square, in the
// ink or in the picture's own colours. Ported from his `halftone`, `screen` and `DOT` (effects.js at dd71277).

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
void main() {
  vec2 k = u_full / u_size, P = gl_FragCoord.xy * k;
  ivec2 grid = textureSize(u_cov, 0);
  vec2 cellSize = u_full / vec2(grid);
  // Four samples a pixel, each with an edge half a pixel soft, as his canvas fills the dots as shapes: the dots' shares
  // of a sample add up, to all of it at most, so dots that nearly touch keep their ink and dots that meet close up with
  // no seam. (The largest share alone, one sample a pixel, left a speck of paper where round dots or the corners of
  // squares meet: each covers only part of that point.)
  float ca = u_rot.x, sa = u_rot.y, s = u_cell, px = max(k.x, k.y) * 0.5;
  vec2 offsets[4] = vec2[4](vec2(-0.25, -0.25), vec2(0.25, -0.25), vec2(-0.25, 0.25), vec2(0.25, 0.25));
  float covered[4] = float[4](0.0, 0.0, 0.0, 0.0), best[4] = float[4](0.0, 0.0, 0.0, 0.0), nearest[4] = float[4](1e9, 1e9, 1e9, 1e9);
  vec3 colour[4] = vec3[4](u_ink, u_ink, u_ink, u_ink);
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
    for (int n = 0; n < 4; n++) {
      vec2 d = P + offsets[n] * k - c;
      float a;
      if (u_square) {
        vec2 q = vec2(d.x * ca + d.y * sa, -d.x * sa + d.y * ca);
        a = clamp((r - abs(q.x)) / px + 0.5, 0.0, 1.0) * clamp((r - abs(q.y)) / px + 0.5, 0.0, 1.0);
      } else a = clamp(edge - length(d) / px + 0.5, 0.0, 1.0);
      if (a <= 0.0) continue;
      // in Original colours the dot a sample lies deepest in gives its colour, the nearest where dots overlap
      float dist = length(d);
      if (a > best[n] + 1e-4 || (a > best[n] - 1e-4 && dist < nearest[n])) {
        colour[n] = own;
        nearest[n] = dist;
      }
      best[n] = max(best[n], a);
      covered[n] += a;
    }
  }
  vec3 c = vec3(0.0);
  for (int n = 0; n < 4; n++) {
    float a = min(covered[n], 1.0);
    c += mix(u_paper, colour[n], a) / 4.0;
  }
  o_col = vec4(c, 1.0);
}`;

const halftone: Effect = {
  shaders: [HALFTONE],
  render(gpu, input) {
    const { width: W, height: H } = input.full, { values, colours, tone } = input;
    const rows = Math.max(8, Math.round(num(values, "detail"))), cell = H / rows, cols = Math.max(8, Math.round(W / cell));
    const grid = readGrid(gpu, input.source, cols, rows);
    const cov = coverage(fieldOf(grid, cols, rows), tone.contrast, tone.light, lightMarks(colours, tone.invert));
    const covTex = gpu.upload(cols, rows, "r32f", cov);
    const dot = gpu.upload(DOT.length, 1, "r32f", DOT);
    let colourTex = null;
    if (colours.original) {
      const dark = lum(colours.paper) < 0.4, bytes = new Uint8Array(cols * rows * 4);
      for (let k = 0; k < cols * rows; k++) {
        bytes.set(dotColour(grid[k * 4], grid[k * 4 + 1], grid[k * 4 + 2], dark), k * 4);
        bytes[k * 4 + 3] = 255;
      }
      colourTex = gpu.upload(cols, rows, "rgba8", bytes);
    }
    const angle = (num(values, "angle") * Math.PI) / 180;
    const out = gpu.target(input.size.width, input.size.height);
    gpu.draw(HALFTONE, out, {
      u_cov: covTex,
      u_colour: colourTex ?? covTex,
      u_dot: dot,
      u_original: colours.original,
      u_square: choice(values, "shape") === "square",
      u_ink: colours.ink.map((v) => v / 255),
      u_paper: colours.paper.map((v) => v / 255),
      u_full: [W, H],
      u_cell: cell,
      u_rot: [Math.cos(angle), Math.sin(angle)],
    });
    gpu.release(covTex, dot, colourTex);
    return out;
  },
};

export default halftone;
