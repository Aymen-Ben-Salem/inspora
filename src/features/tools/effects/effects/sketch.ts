import type { Rgb } from "../engine/colour";
import { choice, type Effect, type EffectInput, num } from "../engine/effect";
import type { Gpu } from "../engine/gpu/gpu";
import { bilinear, blur3 } from "../engine/grid";
import { FIELDS_GLSL } from "../engine/helpers/fields";
import { Strokes } from "../engine/helpers/strokes";
import { type Edges, xdog } from "../engine/helpers/xdog";
import { mulberry32 } from "../engine/random";

// Sketch: loose pencil or charcoal shading under a clean outline. Ported from his final `drawSketch` (the Nov 29 fix,
// effects.js at dd71277): random points kept by the darkness under them, each a short stroke along the form (across the
// light's slope on a smoothed grid), in three layers turned about 35° apart that come in as the tone deepens; the
// picture's edges (xdog) laid over them. Charcoal is broader, softer and darker. Each stroke is laid on by itself, so
// crossings add up as his small batches did; his strokes bowed by a fiftieth of their length, ours run straight.

/** The shading layers: which, how far each turns from the form's way, and the darkness where it starts. */
const LAYERS = [[0, 0, 0.12], [1, 0.62, 0.42], [2, -0.62, 0.68]] as const;

type Look = { charcoal: boolean; pressure: number; length: number; seed: number; ink: Rgb; W: number; H: number };

/** The shading strokes, laid out over the full render: each x0, y0, x1, y1, width, opacity. */
async function shading(edges: Edges, look: Look, step: (progress: number) => Promise<void>): Promise<Float32Array> {
  const { W, H } = look, { L, cols, rows } = edges, Ls = blur3(L, cols, rows, Math.max(1, Math.round(rows / 150))), r = mulberry32(look.seed * 127 + 9), ch = look.charcoal;
  const u = H / 1000, len = H * (0.012 + 0.045 * look.length), sp = H / (ch ? 170 : 240), n = Math.round((W * H) / (sp * sp)), e = Math.max(1, H / rows);
  const at = (fx: number, fy: number) => bilinear(Ls, cols, rows, (fx / W) * cols, (fy / H) * rows);
  const out: number[] = [];
  for (const [layer, turn, from] of LAYERS) {
    await step(layer / LAYERS.length);
    const width = (ch ? 2.6 : 1.1) * u * (layer ? 0.9 : 1), opacity = (ch ? 0.32 : 0.42) * (0.6 + 0.6 * look.pressure);
    for (let i = 0; i < n; i++) {
      const px = r() * W, py = r() * H, need = (1 - at(px, py) - from) / (1 - from);
      if (need <= 0 || r() > need * (0.55 + 0.6 * look.pressure)) continue;
      const gx = at(px + e, py) - at(px - e, py), gy = at(px, py + e) - at(px, py - e), a = Math.atan2(gy, gx) + Math.PI / 2 + turn + (r() - 0.5) * 0.25, l = len * (0.6 + 0.6 * r());
      const dx = (Math.cos(a) * l) / 2, dy = (Math.sin(a) * l) / 2;
      out.push(px - dx, py - dy, px + dx, py + dy, width, opacity);
    }
  }
  return Float32Array.from(out);
}

const laid = new WeakMap<Edges, { key: string; strokes: Float32Array }>();

/** Sketch's shading and edges for a layer, laid out over the full render; the strokes, laid out between checkpoints, are kept while the edges and settings stay. */
export async function sketch(gpu: Gpu, input: Pick<EffectInput, "source" | "full" | "tone" | "colours" | "values" | "seed" | "checkpoint">): Promise<{ edges: Edges; strokes: Float32Array }> {
  const { values, full } = input, edges = xdog(gpu, input, 0.45, 0.45);
  const look: Look = { charcoal: choice(values, "medium") === "charcoal", pressure: num(values, "pressure"), length: num(values, "length"), seed: input.seed, ink: input.colours.ink, W: full.width, H: full.height };
  const key = JSON.stringify(look), had = laid.get(edges);
  if (had?.key === key) return { edges, strokes: had.strokes };
  const strokes = await shading(edges, look, input.checkpoint ?? (async () => {}));
  laid.set(edges, { key, strokes });
  return { edges, strokes };
}

const PAPER = `
uniform vec3 u_paper;
void main() { o_col = vec4(u_paper, 1.0); }`;

// The outline over the shading: the edges read smoothly between their cells, as his canvas enlarged them, inked at
// Outline's strength.
const OUTLINE = `${FIELDS_GLSL}
uniform sampler2D u_under;
uniform sampler2D u_edges;
uniform vec2 u_full;
uniform vec3 u_ink;
uniform float u_strength;
void main() {
  vec2 P = gl_FragCoord.xy * (u_full / u_size);
  vec3 under = texelFetch(u_under, ivec2(gl_FragCoord.xy), 0).rgb;
  float a = clamp(fieldsAt(u_edges, P * vec2(textureSize(u_edges, 0)) / u_full).r, 0.0, 1.0) * u_strength;
  o_col = vec4(mix(under, u_ink, a), 1.0);
}`;

const sketchEffect: Effect = {
  shaders: [PAPER, OUTLINE],
  async render(gpu, input) {
    const { size, full, colours, values } = input, { edges, strokes } = await sketch(gpu, input), pen = new Strokes(size, full);
    for (let s = 0; s < strokes.length; s += 6) pen.segment(strokes[s], strokes[s + 1], strokes[s + 2], strokes[s + 3], strokes[s + 4], strokes[s + 5], colours.ink);
    const shaded = gpu.target(size.width, size.height), ink = colours.ink.map((v) => v / 255), outline = num(values, "outline");
    gpu.draw(PAPER, shaded, { u_paper: colours.paper.map((v) => v / 255) });
    gpu.marks(shaded, "strokes", pen.marks);
    if (outline <= 0) return shaded;
    const field = gpu.uploadKept(edges.cols, edges.rows, "r32f", edges.C), out = gpu.target(size.width, size.height);
    gpu.draw(OUTLINE, out, { u_under: shaded, u_edges: field, u_full: [full.width, full.height], u_ink: ink, u_strength: outline * 0.9 });
    gpu.release(shaded, field);
    return out;
  },
};

export default sketchEffect;
