import { screenArt } from "../engine/helpers/vector";
import { type Effect, type EffectInput, num } from "../engine/effect";
import type { Gpu } from "../engine/gpu/gpu";
import { blur, clamp01 } from "../engine/grid";
import { readGrid } from "../engine/helpers/read";
import { drawScreens, type ScreenPlan, SHADERS } from "../engine/helpers/screens";

// Riso: two inks, each on its own screen, the second a little off register. Each cell takes the amounts of the two
// inks whose overprint best matches its colour (least squares on optical density, in linear light), after the
// picture is levelled to itself. Ported from his `riso` as his Nov 29 fix left it (effects.js at dd71277, with
// `risoLevel`). Its plan (risoPlan) is the SVG export's too.

/** An sRGB value 0..255 in linear light. */
const lin = (v: number) => {
  v /= 255;
  return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
};

/**
 * The cells' colours, 0..1, three a cell, levelled to the picture itself, one curve for all three channels so hue is
 * kept: stretched between its 1st and 99th percentiles, a gamma that pulls its median a third of the way toward mid
 * grey (a high-key photo gets ink in its mids, a dark one gets paper back), and a wide, gentle local contrast, so a
 * white subject on a pale ground still separates.
 */
export function levelled(grid: ArrayLike<number>, cols: number, rows: number): Float32Array {
  const n = cols * rows, L = new Float32Array(n), hist = new Uint32Array(256), out = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) {
    const l = (0.2126 * grid[i * 4] + 0.7152 * grid[i * 4 + 1] + 0.0722 * grid[i * 4 + 2]) / 255;
    L[i] = l;
    hist[Math.min(255, (l * 255) | 0)]++;
  }
  const pct = (p: number) => {
    for (let v = 0, c = 0; v < 256; v++) if ((c += hist[v]) >= n * p) return v / 255;
    return 1;
  };
  const lo = pct(0.01), hi = Math.max(lo + 0.2, pct(0.99)), med = clamp01((pct(0.5) - lo) / (hi - lo));
  const target = med + (0.6 - med) * 0.35, g = med > 0.02 && med < 0.98 ? Math.min(1.8, Math.max(0.6, Math.log(target) / Math.log(med))) : 1;
  const curve = (v: number) => clamp01((v - lo) / (hi - lo)) ** g;
  const Lc = L.map(curve), r = Math.max(1, Math.round(Math.min(cols, rows) * 0.08)), B = blur(blur(Lc, cols, rows, r), cols, rows, r);
  for (let i = 0; i < n; i++) {
    const add = 0.35 * (Lc[i] - B[i]); // local contrast, added to every channel alike
    for (let c = 0; c < 3; c++) out[i * 3 + c] = clamp01(curve(grid[i * 4 + c] / 255) + add);
  }
  return out;
}

/** Riso's two screens over the full render: the first ink at 15°, the second at 75°, moved off register by Register. */
export function risoPlan(gpu: Gpu, input: Pick<EffectInput, "source" | "full" | "values" | "colours" | "tone">): ScreenPlan {
  const { width: W, height: H } = input.full, { values, colours, tone } = input;
  const rows = Math.max(8, Math.round(num(values, "detail"))), cell = H / rows, cols = Math.max(8, Math.round(W / cell)), n = cols * rows;
  const paper = colours.paper.map(lin);
  const density = (rgb: readonly number[]) => rgb.map((v, i) => -Math.log(Math.max(1e-3, Math.min(1, v / Math.max(1e-3, paper[i])))));
  const dA = density(colours.ink.map(lin)), dB = density(colours.ink2.map(lin));
  const aa = dA[0] ** 2 + dA[1] ** 2 + dA[2] ** 2 || 1e-6, bb = dB[0] ** 2 + dB[1] ** 2 + dB[2] ** 2 || 1e-6;
  const ab = dA[0] * dB[0] + dA[1] * dB[1] + dA[2] * dB[2], det = aa * bb - ab * ab;
  const RGB = levelled(readGrid(gpu, input.source, cols, rows), cols, rows), A = new Float32Array(n), B = new Float32Array(n), D = [0, 0, 0];
  for (let i = 0; i < n; i++) {
    for (let c = 0; c < 3; c++) {
      let v = clamp01((RGB[i * 3 + c] - 0.5) * tone.contrast + 0.5 + tone.light);
      if (tone.invert) v = 1 - v;
      D[c] = -Math.log(Math.max(1e-3, Math.min(1, lin(255 * v) / Math.max(1e-3, paper[c]))));
    }
    const pa = dA[0] * D[0] + dA[1] * D[1] + dA[2] * D[2], pb = dB[0] * D[0] + dB[1] * D[1] + dB[2] * D[2];
    let a = det > 1e-6 ? (pa * bb - pb * ab) / det : pa / aa, b = det > 1e-6 ? (pb * aa - pa * ab) / det : 0;
    if (a < 0) {
      a = 0;
      b = pb / bb;
    } else if (b < 0) {
      b = 0;
      a = pa / aa;
    }
    A[i] = clamp01(a);
    B[i] = clamp01(b);
  }
  const sh = num(values, "shift") * cell;
  return {
    cols,
    rows,
    cell,
    shape: "round",
    paper: colours.paper,
    blend: "multiply",
    screens: [
      { cov: A, angle: 15, offset: [0, 0], ink: colours.ink },
      { cov: B, angle: 75, offset: [sh * 0.8, sh * 0.6], ink: colours.ink2 },
    ],
  };
}

const riso: Effect = {
  shaders: SHADERS,
  render: (gpu, input) => drawScreens(gpu, risoPlan(gpu, input), input.size, input.full),
  vector: (gpu, input) => screenArt(risoPlan(gpu, input), input.full),
};

export default riso;
