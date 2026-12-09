// OKLab (Björn Ottosson's), where colour distances and blends look even, for effects that compare colours on the CPU.
// The effects folder carries its own copy rather than importing the site's colour code: the Safari check builds the
// engine from src/features/tools/effects alone.

/** An sRGB byte's linear light, by table. */
export const LINEAR = Float32Array.from({ length: 256 }, (_, i) => {
  const v = i / 255;
  return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
});

/** Linear RGB to OKLab: [L, a, b]. */
export function oklab(r: number, g: number, b: number): [number, number, number] {
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  return [
    0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
  ];
}

/** sRGB bytes to OKLab. */
export const oklabOfBytes = (r: number, g: number, b: number) => oklab(LINEAR[r], LINEAR[g], LINEAR[b]);

const SRGB = Uint8ClampedArray.from({ length: 4097 }, (_, i) => {
  const v = i / 4096;
  return 255 * (v <= 0.0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - 0.055);
});

/** Linear light to an sRGB byte, as his `byte`: a table of 4096 steps read at the step below the value, so a byte can come out one under rounding. */
export const srgbByte = (v: number) => SRGB[v >= 1 ? 4096 : v > 0 ? (v * 4096) | 0 : 0];

/** OKLab to sRGB bytes, out-of-gamut channels clamped: oklab's inverse. */
export function unlab(L: number, a: number, b: number): [number, number, number] {
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3, m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3, s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
  return [
    srgbByte(4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s),
    srgbByte(-1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s),
    srgbByte(-0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s),
  ];
}
