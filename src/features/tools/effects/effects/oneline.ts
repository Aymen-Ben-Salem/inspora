import { ribbonShapes, vectorArt } from "../engine/helpers/vector";
import { lightMarks } from "../engine/colour";
import { choice, type Effect, type EffectInput, num } from "../engine/effect";
import type { Gpu } from "../engine/gpu/gpu";
import { bilinear, coverage, steadyTone } from "../engine/grid";
import { type Kept, keptFor } from "../engine/helpers/kept";
import { drawRibbons, type Point, type Ribbon, SHADERS as RIBBON_SHADERS } from "../engine/helpers/lines";
import { fieldOf, readGrid } from "../engine/helpers/read";

// One line: the picture drawn with one unbroken line, as ribbons. Ported from his `oneline` (effects.js at dd71277):
// Spiral, an Archimedean spiral out from a centre, stepped by arc length so its points stay even, swelling across its
// own spacing where the picture is dark; Rings, the same as closed circles; Squiggle, rows drawn with a pen of one width
// whose waves tighten and deepen in the darks. Each ribbon breaks at the frame's edge, so the SVG holds what shows.

type Look = { kind: string; detail: number; size: number; wave: number; cx: number; cy: number; contrast: number; light: number; marksLight: boolean; W: number; H: number };

/** The line's spacing and the grid it reads the picture on: a squiggle needs room to wave, so it has fewer rows for the same Turns. */
function spacing(look: Pick<Look, "kind" | "detail" | "cx" | "cy" | "W" | "H">) {
  const { W, H } = look, squiggle = look.kind === "squiggle", n = Math.max(6, Math.round(squiggle ? look.detail * 0.6 : look.detail));
  const cx = look.cx * W, cy = look.cy * H, R = Math.hypot(Math.max(cx, W - cx), Math.max(cy, H - cy)), sp = squiggle ? H / n : R / n;
  return { n, sp, cx, cy, cols: Math.max(8, Math.round(W / Math.max(1, sp / 2))), rows: Math.max(8, Math.round(H / Math.max(1, sp / 2))) };
}

function layOut(grid: Uint8Array, look: Look): Ribbon[] {
  const { W, H } = look, { n, sp, cx, cy, cols, rows } = spacing(look), m = sp;
  const cov = coverage(fieldOf(grid, cols, rows), look.contrast, look.light, look.marksLight), at = (x: number, y: number) => bilinear(cov, cols, rows, (x / W) * cols, (y / H) * rows);
  const paths: Ribbon[] = [];
  let top: Point[] = [], bot: Point[] = [];
  const cut = () => {
    if (top.length > 1) paths.push([top, bot]);
    top = [];
    bot = [];
  };
  const put = (x: number, y: number, nx: number, ny: number, h: number) => {
    if (x < -m || y < -m || x > W + m || y > H + m) return cut();
    top.push([x + nx * h, y + ny * h]);
    bot.push([x - nx * h, y - ny * h]);
  };
  if (look.kind === "squiggle") { // a fixed pen; the wave's length shrinks to a quarter and its depth grows with the ink
    const pen = Math.max(0.35, sp * 0.09 * look.size), l0 = sp * 1.1, step = Math.max(0.5, Math.min((l0 * 0.25) / 6, H / 900));
    for (let j = 0; j < n; j++) {
      const y0 = (j + 0.5) * sp;
      let phase = 0, py = y0, px = -m;
      for (let x = -m; x <= W + m; x += step) {
        const c = at(x, y0) ** 1.3; // a gamma: the mid tones stay open, so faces read
        phase += (2 * Math.PI * step) / (l0 * (1 - 0.75 * c));
        const y = y0 + Math.sin(phase) * look.wave * sp * 0.8 * c, dx = x - px, dy = y - py, d = Math.hypot(dx, dy) || 1;
        if (x > -m) put(x, y, -dy / d, dx / d, pen);
        px = x;
        py = y;
      }
      cut();
    }
    return paths;
  }
  const half = (x: number, y: number) => Math.max(0.25, at(x, y) * sp * 0.5 * look.size); // half the ribbon: a full dark fills the spacing
  if (look.kind === "rings") {
    for (let k = 1; k <= n; k++) {
      const r = k * sp, st = Math.max(sp / 2, H / 900) / r;
      for (let a = 0; a <= 2 * Math.PI + st; a += st) {
        const ca = Math.cos(a), sa = Math.sin(a), x = cx + ca * r, y = cy + sa * r;
        put(x, y, ca, sa, half(x, y));
      }
      cut();
    }
    return paths;
  }
  const step = Math.max(sp / 2, H / 900), end = 2 * Math.PI * n; // the spiral: r = sp·θ/2π, θ advanced by step / r for even points
  for (let th = 0.5; th < end; ) {
    const r = (sp * th) / (2 * Math.PI), ca = Math.cos(th), sa = Math.sin(th), x = cx + ca * r, y = cy + sa * r;
    const tx = (ca * sp) / (2 * Math.PI) - sa * r, ty = (sa * sp) / (2 * Math.PI) + ca * r, d = Math.hypot(tx, ty) || 1;
    put(x, y, ty / d, -tx / d, half(x, y));
    th += step / Math.max(r, step);
  }
  cut();
  return paths;
}

const kept: Kept<Ribbon[]> = new WeakMap();

/** The line for a layer as ribbons over the full render's frame (also what its SVG draws). */
export function oneLine(gpu: Gpu, input: Pick<EffectInput, "source" | "full" | "tone" | "colours" | "values">): Ribbon[] {
  const { width: W, height: H } = input.full, { values } = input, tone = steadyTone(input.tone);
  const look: Look = {
    kind: choice(values, "kind"), detail: num(values, "detail"), size: num(values, "size"), wave: num(values, "wave"), cx: num(values, "cx"), cy: num(values, "cy"),
    contrast: tone.contrast, light: tone.light, marksLight: lightMarks(input.colours, tone.invert), W, H,
  };
  const { cols, rows } = spacing(look), grid = readGrid(gpu, input.source, cols, rows);
  return keptFor(kept, grid, JSON.stringify(look), () => layOut(grid, look));
}

const oneline: Effect = {
  shaders: RIBBON_SHADERS,
  render(gpu, input) {
    return drawRibbons(gpu, input.colours.paper, oneLine(gpu, input), input.colours.ink, input.size, input.full);
  },
  vector: (gpu, input) => vectorArt(input.full, input.colours.paper, [{ kind: "polygons", fill: input.colours.ink, polygons: ribbonShapes(oneLine(gpu, input)) }]),
};

export default oneline;
