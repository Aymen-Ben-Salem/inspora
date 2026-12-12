import type { Gpu, Surface } from "../gpu/gpu";

// The colours of a thin film (a soap bubble, an oil slick, a holographic foil) by the light's path through it: his
// `filmLUT` and `filmRaw` (effects.js at dd71277), which Chrome's holo metal and Holo's kinds read. Light of each
// wavelength from 380 to 730 nm is weighed by the CIE colour-matching functions (Wyman's fit), cancelled or reinforced
// by the film (sin² of π × path / wavelength), summed to XYZ and taken to linear sRGB against white.

/** Steps of the optical path, 0 to 2400 nm in 2 nm steps. */
export const FILM_STEPS = 1200;

const tables: { muted?: Float32Array; raw?: Float32Array } = {};

/**
 * The film's colour by path, a step at a time, three numbers a step and then each step's brightness. `muted` (his
 * `filmLUT`, Chrome's holo and Holo's foils): the hue over its own brightness, a touch muted (0.12 + 0.88 × colour ÷
 * brightness, at most 2.4), and the brightness at most 1.6. `raw` (his `filmRaw`, Holo's Thin film and Oil slick): the
 * reflected colour itself in linear light (white 1 on average) and its luminance. Worked out once each.
 */
export function filmTable(kind: "muted" | "raw" = "muted"): Float32Array {
  const kept = tables[kind];
  if (kept) return kept;
  const g = (l: number, m: number, a: number, b: number) => Math.exp(-0.5 * ((l - m) / (l < m ? a : b)) ** 2), N = FILM_STEPS, out = new Float32Array(N * 4), wl: number[][] = [];
  for (let l = 380; l <= 730; l += 5) wl.push([l, 1.056 * g(l, 599.8, 37.9, 31) + 0.362 * g(l, 442, 16, 26.7) - 0.065 * g(l, 501.1, 20.4, 26.2), 0.821 * g(l, 568.8, 46.9, 40.5) + 0.286 * g(l, 530.9, 16.3, 31.1), 1.217 * g(l, 437, 11.8, 36) + 0.681 * g(l, 459, 26, 13.8)]);
  const rgb = (X: number, Y: number, Z: number) => [3.2406 * X - 1.5372 * Y - 0.4986 * Z, -0.9689 * X + 1.8758 * Y + 0.0415 * Z, 0.0557 * X - 0.204 * Y + 1.057 * Z];
  let X = 0, Y = 0, Z = 0;
  for (const [, a, b, c] of wl) {
    X += a;
    Y += b;
    Z += c;
  }
  const white = rgb(X * 0.5, Y * 0.5, Z * 0.5);
  for (let i = 0; i < N; i++) {
    const path = (i / N) * 2400;
    X = Y = Z = 0;
    for (const [l, a, b, c] of wl) {
      const r = Math.sin((Math.PI * path) / l) ** 2;
      X += a * r;
      Y += b * r;
      Z += c * r;
    }
    const c = rgb(X, Y, Z).map((v, k) => Math.max(0, v / white[k])), lum = 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
    if (kind === "raw") {
      out.set(c, i * 3);
      out[N * 3 + i] = lum;
    } else {
      const y = Math.max(0.2, lum);
      for (let k = 0; k < 3; k++) out[i * 3 + k] = 0.12 + 0.88 * Math.min(2.4, c[k] / y);
      out[N * 3 + i] = Math.min(1.6, y);
    }
  }
  return (tables[kind] = out);
}

/** What the kept tables hang on (gpu.kept). */
const FILM = {};

/**
 * A table on the GPU, FILM_STEPS × 1 rgba32f: a step's colour in rgb, its brightness in a. Read it with texelFetch
 * (a float texture Safari can't filter). Kept while spare; release it after drawing like any other surface.
 */
export function filmSurface(gpu: Gpu, kind: "muted" | "raw" = "muted"): Surface {
  return gpu.kept(FILM, kind, () => {
    const t = filmTable(kind), N = FILM_STEPS, data = new Float32Array(N * 4);
    for (let i = 0; i < N; i++) data.set([t[i * 3], t[i * 3 + 1], t[i * 3 + 2], t[N * 3 + i]], i * 4);
    return gpu.upload(N, 1, "rgba32f", data);
  });
}
