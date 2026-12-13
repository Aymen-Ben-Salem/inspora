import { screenArt } from "../engine/helpers/vector";
import { lum, rgbOf } from "../engine/colour";
import { choice, type Effect, type EffectInput, num } from "../engine/effect";
import type { Gpu } from "../engine/gpu/gpu";
import { clamp01, smooth, toned } from "../engine/grid";
import { readGrid } from "../engine/helpers/read";
import { drawScreens, type ScreenPlan, SHADERS } from "../engine/helpers/screens";
import { fieldEAOf } from "../engine/helpers/tone-ea";

// Newsprint: the colours split into four process inks, each on its own screen (C 15°, M 75°, Y 0°, K 45°), the
// colour screens a touch off register. All of the grey goes to black, so neutrals print as clean black rosettes and
// colour shows only where the picture has it. On dark paper it turns round: red, green and blue screens and a light
// key, added as light. Ported from his `newsprint` as his Nov 29 fix left it (effects.js at dd71277). Its plan
// (newsprintPlan) is the SVG export's too.

/** Process inks on light paper (cyan, magenta, yellow), and the light ones that stand in for them on dark paper. */
const ON_LIGHT = ["#00a0dc", "#e4007c", "#ffe600"].map((hex) => rgbOf(hex));
const ON_DARK = ["#ff4438", "#36d96a", "#4b78ff"].map((hex) => rgbOf(hex));
const ANGLES = [15, 75, 0, 45];
/** Each screen's way off register, in Register × the screen's pitch. */
const OFF: readonly (readonly [number, number])[] = [[0.55, 0.3], [-0.4, 0.5], [0.25, -0.55], [0, 0]];

/**
 * Half the picture's own darkest light (its 1st percentile), lifted back after the stretch: a picture with no true
 * black (a mid-blue sky its darkest part) keeps that sky mid-blue, not navy. A real black (under about 3%) stays black.
 */
export function newsFloor(grid: ArrayLike<number>, n: number): number {
  const hist = new Uint32Array(256);
  for (let i = 0; i < n; i++) hist[Math.min(255, (0.2126 * grid[i * 4] + 0.7152 * grid[i * 4 + 1] + 0.0722 * grid[i * 4 + 2]) | 0)]++;
  let lo = 0;
  for (let c = 0; lo < 255 && (c += hist[lo]) < n * 0.01; ) lo++;
  return 0.5 * (lo / 255) * smooth(0.03, 0.12, lo / 255);
}

/** Newsprint's four screens over the full render. */
export function newsprintPlan(gpu: Gpu, input: Pick<EffectInput, "source" | "full" | "values" | "colours" | "tone">): ScreenPlan {
  const { width: W, height: H } = input.full, { values, colours, tone } = input;
  const rows = Math.max(8, Math.round(num(values, "detail"))), cell = H / rows, cols = Math.max(8, Math.round(W / cell)), n = cols * rows;
  const grid = readGrid(gpu, input.source, cols, rows), dark = lum(colours.paper) < 0.4, floor = newsFloor(grid, n);
  // each cell's light set by the edge-aware field (gentler than the plain one: a white horse stays light), its hue kept
  const T = toned(fieldEAOf(grid, cols, rows, 0.35), tone.contrast, tone.light), P = [0, 1, 2, 3].map(() => new Float32Array(n));
  for (let i = 0; i < n; i++) {
    let r = grid[i * 4] / 255, g = grid[i * 4 + 1] / 255, b = grid[i * 4 + 2] / 255;
    const l0 = 0.2126 * r + 0.7152 * g + 0.0722 * b, lt = T[i] + floor * (1 - T[i]);
    if (lt < l0) {
      const f = lt / Math.max(1e-3, l0); // darker: toward black
      r *= f;
      g *= f;
      b *= f;
    } else {
      const f = (1 - lt) / Math.max(1e-3, 1 - l0); // lighter: toward white
      r = 1 - (1 - r) * f;
      g = 1 - (1 - g) * f;
      b = 1 - (1 - b) * f;
    }
    if (tone.invert !== !dark) {
      // Invert turns the colours round, and so does printing on light paper, where they become ink amounts
      r = 1 - r;
      g = 1 - g;
      b = 1 - b;
    }
    // grey-component replacement: all the grey to black; the colour plates carry only the colour, less a small floor
    // (a 4% tint prints no dots), divided by 1 - 0.65 K rather than 1 - K, so a near-black's tint isn't blown up
    const k = Math.min(r, g, b), q = 1 - 0.65 * k, plate = (v: number) => clamp01(((v - k) / q - 0.04) / 0.96);
    P[0][i] = plate(r);
    P[1][i] = plate(g);
    P[2][i] = plate(b);
    P[3][i] = k;
  }
  const inks = [...(dark ? ON_DARK : ON_LIGHT), colours.ink], sh = num(values, "shift") * cell;
  return {
    cols,
    rows,
    cell,
    shape: choice(values, "shape") === "square" ? "square" : "round",
    paper: colours.paper,
    blend: dark ? "screen" : "multiply",
    screens: P.map((cov, c) => ({ cov, angle: ANGLES[c], offset: [OFF[c][0] * sh, OFF[c][1] * sh] as const, ink: inks[c] })),
  };
}

const newsprint: Effect = {
  shaders: SHADERS,
  render: (gpu, input) => drawScreens(gpu, newsprintPlan(gpu, input), input.size, input.full),
  vector: (gpu, input) => screenArt(newsprintPlan(gpu, input), input.full),
};

export default newsprint;
