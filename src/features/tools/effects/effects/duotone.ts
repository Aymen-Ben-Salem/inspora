import { lightMarks, type Rgb } from "../engine/colour";
import { choice, type Effect } from "../engine/effect";
import { sample } from "../engine/gpu/passes";
import { blur, stretchedLight, stretchOf } from "../engine/grid";
import { readGrid } from "../engine/helpers/read";
import { mulberry32 } from "../engine/random";

// Duotone: every tone of the picture mapped from the paper to the ink along a soft S curve, or through a palette
// from light to dark (a gradient map). Brushed stops the picture at a ragged edge a few percent in from the sheet,
// as a hand-coated sun print does. Ported from his `drawTone` and `edgeNoise` (effects.js at dd71277), which read
// the picture's light at every pixel: here the picture is sampled at the size drawn, and the stretch and the wide
// blur of its local contrast come from a grid, which they need no finer.

/** The map's steps: 1024 between the paper (no ink) and the ink. */
const STEPS = 1024;

/**
 * The colours of the map, STEPS + 1 of them as RGBA bytes: from the paper to the ink along a smoothstep, or with a
 * palette through each of its colours in turn, the paper on the lights and the ink in the deepest shadow.
 */
export function toneMap(paper: Rgb, ink: Rgb, palette: readonly Rgb[]): Uint8Array {
  const stops = [paper, ...palette, ink], seg = stops.length - 1, out = new Uint8Array((STEPS + 1) * 4);
  for (let i = 0; i <= STEPS; i++) {
    let c = i / STEPS;
    if (seg === 1) c = c * c * (3 - 2 * c);
    const t = c * seg, j = Math.min(seg - 1, Math.floor(t)), f = t - j;
    for (let q = 0; q < 3; q++) out[i * 4 + q] = Math.round(stops[j][q] + (stops[j + 1][q] - stops[j][q]) * f);
    out[i * 4 + 3] = 255;
  }
  return out;
}

/** His edgeNoise's octaves: [frequency, amount]. Each side of the sheet draws frequency + 2 random points an octave. */
const OCTAVES = [[6, 0.5], [23, 0.3], [97, 0.2]] as const;
const SIDE_POINTS = OCTAVES.reduce((n, [f]) => n + f + 2, 0);
/** The shader's sum of the octaves, each reading its own points along the side's row of `u_edges`. */
const RAGGED = OCTAVES.map(([f, amount], o) => `${amount.toFixed(1)} * octave(side, ${OCTAVES.slice(0, o).reduce((n, [g]) => n + g + 2, 0)}, ${f.toFixed(1)}, u)`).join(" + ");

/** The brushed edge's random points: four rows (top, bottom, left, right), in the order his stream drew them. */
export function edgePoints(seed: number): Float32Array {
  const random = mulberry32(seed), out = new Float32Array(SIDE_POINTS * 4);
  for (let i = 0; i < out.length; i++) out[i] = random();
  return out;
}

const DUOTONE = `
uniform sampler2D u_pic;
uniform sampler2D u_blur;
uniform sampler2D u_map;
uniform sampler2D u_edges;
uniform vec2 u_stretch; // from, span
uniform vec2 u_tone; // contrast, light
uniform bool u_lightMarks;
uniform bool u_brushed;
uniform vec2 u_full;
uniform float u_margin;
uniform float u_band;
// one octave of a side's noise at a fraction u along it: his points, joined by smoothsteps
float octave(int side, int first, float f, float u) {
  float t = u * f, i0 = clamp(floor(t), 0.0, f), w = t - i0;
  w = w * w * (3.0 - 2.0 * w);
  int i = first + int(i0);
  return mix(texelFetch(u_edges, ivec2(i, side), 0).r, texelFetch(u_edges, ivec2(i + 1, side), 0).r, w);
}
float ragged(int side, float u) { return ${RAGGED}; }
void main() {
  // at: the pixel's index in the full render (in a draft, between the indices it stands for)
  vec2 k = u_full / u_size, at = gl_FragCoord.xy * k - 0.5;
  float l = clamp((dot(texelFetch(u_pic, ivec2(gl_FragCoord.xy), 0).rgb, LUMA) - u_stretch.x) / u_stretch.y, 0.0, 1.0);
  float b = bilin(u_blur, (at + 0.5) * vec2(textureSize(u_blur, 0)) / u_full).r;
  l = clamp(l + 0.6 * (l - b), 0.0, 1.0); // local contrast: a wide unsharp mask
  l = clamp((l - 0.5) * u_tone.x + 0.5 + u_tone.y, 0.0, 1.0);
  float cov = u_lightMarks ? l : 1.0 - l;
  if (u_brushed) {
    float W = u_full.x, H = u_full.y;
    float inset = min(
      min(at.y - u_margin - u_band * ragged(0, at.x / W), H - 1.0 - at.y - u_margin - u_band * ragged(1, at.x / W)),
      min(at.x - u_margin - u_band * ragged(2, at.y / H), W - 1.0 - at.x - u_margin - u_band * ragged(3, at.y / H)));
    cov *= clamp(inset / (u_band * 0.35) + 0.5, 0.0, 1.0);
  }
  o_col = vec4(texelFetch(u_map, ivec2(int(floor(cov * ${STEPS}.0 + 0.5)), 0), 0).rgb, 1.0);
}`;

/** The grid the stretch and the local contrast's blur are read from: a quarter of the frame's height, at most 256 rows. */
const GRID_ROWS = 256;

const duotone: Effect = {
  shaders: [DUOTONE],
  render(gpu, input) {
    const { width: W, height: H } = input.full, { colours, tone } = input;
    const rows = Math.max(2, Math.min(GRID_ROWS, Math.round(H / 4))), cols = Math.max(2, Math.round((W * rows) / H)), n = cols * rows;
    const grid = readGrid(gpu, input.source, cols, rows), L = stretchedLight(grid, cols, rows), { from, span } = stretchOf(grid, n);
    const r = Math.max(1, Math.round(Math.min(cols, rows) * 0.05)), wide = blur(blur(L, cols, rows, r), cols, rows, r);
    const pic = sample(gpu, input.source, input.size.width, input.size.height);
    const blurred = gpu.upload(cols, rows, "r32f", wide);
    const map = gpu.upload(STEPS + 1, 1, "rgba8", toneMap(colours.paper, colours.ink, colours.palette));
    const edges = gpu.upload(SIDE_POINTS, 4, "r32f", edgePoints(input.seed));
    const short = Math.min(W, H), out = gpu.target(input.size.width, input.size.height);
    gpu.draw(DUOTONE, out, {
      u_pic: pic,
      u_blur: blurred,
      u_map: map,
      u_edges: edges,
      u_stretch: [from, span],
      u_tone: [tone.contrast, tone.light],
      u_lightMarks: lightMarks(colours, tone.invert),
      u_brushed: choice(input.values, "edge") === "brushed",
      u_full: [W, H],
      u_margin: Math.round(short * 0.06),
      u_band: short * 0.035,
    });
    gpu.release(pic, blurred, map, edges);
    return out;
  },
};

export default duotone;
