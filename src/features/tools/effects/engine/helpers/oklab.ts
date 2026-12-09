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
