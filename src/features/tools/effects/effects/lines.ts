import { ribbonShapes, vectorArt } from "../engine/helpers/vector";
import { lightMarks } from "../engine/colour";
import { choice, type Effect, type EffectInput, num } from "../engine/effect";
import { blur, coverage } from "../engine/grid";
import type { Gpu } from "../engine/gpu/gpu";
import { drawRibbons, type LineStyle, lines, SHADERS as RIBBON_SHADERS } from "../engine/helpers/lines";
import { PAPER } from "../engine/helpers/paper";
import { fieldOf, readGrid } from "../engine/helpers/read";
import { Strokes } from "../engine/helpers/strokes";

// Lines: an engraver's line screen. Straight, Wave and Hatch are ribbons whose width follows the ink (the shared
// `lines`, ported from his final `linesNew`, effects.js at dd71277). Angles is a grid of small chevrons, each turned by
// the picture's tone, its arms growing with the ink: an op-art method. His Angles was shaped after one 1968 plotter
// drawing (its row ratio, its chevrons' apex and its diagonal sweep were measured from that sheet), so ours keeps only
// the method (Image Effects spec, "Effects and kinds that came from X posts"): square cells, right-angled chevrons,
// arms of our own lengths, and no sweep, plotter wobble or preset.

/** Angles' rows for a Detail: a third of the lines the other kinds draw, so a chevron has room to turn. */
export const angleRows = (detail: number) => Math.max(6, Math.round(detail / 3));

/** A chevron's two arms meet at a right angle: each leaves the vertex 45° off the way it points. */
const HALF_APEX = Math.PI / 4;

/** Lines' Angles: each chevron as its three points (one arm's end, the vertex, the other arm's end), x, y in the full render's pixels, and the pen's width. */
export type Chevrons = { readonly points: Float32Array; readonly width: number };

/**
 * The chevrons for a layer: one a cell of a square grid over the full render, turned by the smoothed tone (Turn: how
 * many whole turns the tone's range spans) from Angle, its arms from a short tick in the lights to nearly filling the
 * cell in the darks. Weight sets the pen.
 */
export function chevrons(gpu: Gpu, input: Pick<EffectInput, "source" | "full" | "tone" | "colours" | "values">): Chevrons {
  const { width: W, height: H } = input.full, { tone, values } = input;
  const rows = angleRows(num(values, "detail")), cell = H / rows, cols = Math.max(4, Math.round(W / cell)), cw = W / cols;
  const ink = coverage(fieldOf(readGrid(gpu, input.source, cols, rows), cols, rows), tone.contrast, tone.light, lightMarks(input.colours, tone.invert));
  const soft = blur(blur(ink, cols, rows, 1), cols, rows, 1); // the turn reads the tone smoothed, so neighbours turn together
  const base = (num(values, "angle") * Math.PI) / 180, turn = num(values, "turn"), points = new Float32Array(cols * rows * 6);
  for (let j = 0, k = 0; j < rows; j++)
    for (let i = 0; i < cols; i++, k++) {
      const th = base + 2 * Math.PI * turn * soft[k], a = cell * (0.12 + 0.46 * ink[k]); // the arm
      const dx = Math.cos(th), dy = Math.sin(th), cx = (i + 0.5) * cw, cy = (j + 0.5) * cell;
      const vx = cx + dx * a * Math.cos(HALF_APEX) * 0.5, vy = cy + dy * a * Math.cos(HALF_APEX) * 0.5; // the vertex points along th; the chevron's middle sits on the cell's centre
      const a1 = th + Math.PI + HALF_APEX, a2 = th + Math.PI - HALF_APEX;
      points.set([vx + Math.cos(a1) * a, vy + Math.sin(a1) * a, vx, vy, vx + Math.cos(a2) * a, vy + Math.sin(a2) * a], k * 6);
    }
  return { points, width: Math.max(0.7, cell * 0.09 * num(values, "weight")) };
}

const linesEffect: Effect = {
  shaders: [PAPER, ...RIBBON_SHADERS],
  render(gpu, input) {
    const { size, full, colours, values } = input, style = choice(values, "style");
    if (style === "angles") {
      const { points, width } = chevrons(gpu, input), pen = new Strokes(size, full);
      for (let p = 0; p < points.length; p += 6) pen.line(points.subarray(p, p + 6), width, 1, colours.ink);
      const out = gpu.target(size.width, size.height);
      gpu.draw(PAPER, out, { u_paper: colours.paper.map((v) => v / 255) });
      gpu.marks(out, "strokes", pen.marks);
      return out;
    }
    const ribbons = lines(gpu, input, { style: style as LineStyle, detail: num(values, "detail"), angle: num(values, "angle") });
    return drawRibbons(gpu, colours.paper, ribbons, colours.ink, size, full);
  },
  vector(gpu, input) {
    const { full, colours, values } = input, style = choice(values, "style");
    if (style === "angles") {
      const { points, width } = chevrons(gpu, input), lines: Float32Array[] = [];
      for (let p = 0; p < points.length; p += 6) lines.push(points.subarray(p, p + 6));
      return vectorArt(full, colours.paper, [{ kind: "strokes", stroke: colours.ink, width, lines }]);
    }
    const ribbons = lines(gpu, input, { style: style as LineStyle, detail: num(values, "detail"), angle: num(values, "angle") });
    return vectorArt(full, colours.paper, [{ kind: "polygons", fill: colours.ink, polygons: ribbonShapes(ribbons) }]);
  },
};

export default linesEffect;
