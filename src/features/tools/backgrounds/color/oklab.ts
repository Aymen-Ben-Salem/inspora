// OKLab (Björn Ottosson, 2020): a perceptual colour space where blends keep their brightness and don't go
// muddy. The renderer sends palettes to the GPU in OKLab; ticket 05 builds the palette tools on the same maths.

export type Oklab = readonly [L: number, a: number, b: number];

const HEX = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/i;

/** True for "#rgb" or "#rrggbb" (the # is optional). */
export function isHex(value: string): boolean {
  return HEX.test(value.trim());
}

/** sRGB channels 0..1 from "#rgb" or "#rrggbb"; null when it isn't a hex colour. */
export function hexToSrgb(hex: string): [number, number, number] | null {
  const match = HEX.exec(hex.trim());
  if (!match) return null;
  const digits = match[1].length === 3 ? [...match[1]].map((c) => c + c).join("") : match[1];
  return [0, 2, 4].map((i) => Number.parseInt(digits.slice(i, i + 2), 16) / 255) as [number, number, number];
}

export const srgbToLinear = (v: number) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
export const linearToSrgb = (v: number) => (v <= 0.0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - 0.055);

export function linearToOklab(r: number, g: number, b: number): Oklab {
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  return [
    0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
  ];
}

export function oklabToLinear([L, a, b]: Oklab): [number, number, number] {
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
  return [
    4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
  ];
}

/** A hex colour in OKLab; anything that isn't a hex colour reads as black. */
export function hexToOklab(hex: string): Oklab {
  const rgb = hexToSrgb(hex) ?? [0, 0, 0];
  return linearToOklab(srgbToLinear(rgb[0]), srgbToLinear(rgb[1]), srgbToLinear(rgb[2]));
}

/** An OKLab colour as "#rrggbb", clipped to sRGB. */
export function oklabToHex(lab: Oklab): string {
  return (
    "#" +
    oklabToLinear(lab)
      .map((v) => Math.round(Math.min(1, Math.max(0, linearToSrgb(Math.max(0, v)))) * 255).toString(16).padStart(2, "0"))
      .join("")
  );
}

/** A colour's chroma (how colourful it is) and hue angle in radians, from OKLab. */
export const chromaOf = ([, a, b]: Oklab) => Math.hypot(a, b);
export const hueOf = ([, a, b]: Oklab) => Math.atan2(b, a);

const inGamut = (lab: Oklab) => oklabToLinear(lab).every((v) => v >= -1e-4 && v <= 1 + 1e-4);

/**
 * An OKLCH colour (lightness 0..1, chroma, hue in radians) as "#rrggbb". A colour sRGB can't show keeps its
 * lightness and hue and loses chroma until it fits, so a light colour stays exactly as light: clipping each
 * channel instead would darken it and turn its hue.
 */
export function oklchToHex(L: number, C: number, h: number): string {
  // black and white have no chroma to give: the gamut check's tolerance would let a trace of one through
  if (L <= 0) return "#000000";
  if (L >= 1) return "#ffffff";
  const lightness = L;
  const at = (c: number): Oklab => [lightness, c * Math.cos(h), c * Math.sin(h)];
  let chroma = Math.max(0, C);
  if (!inGamut(at(chroma))) {
    let low = 0;
    let high = chroma;
    for (let i = 0; i < 20; i++) {
      const mid = (low + high) / 2;
      if (inGamut(at(mid))) low = mid;
      else high = mid;
    }
    chroma = low;
  }
  return oklabToHex(at(chroma));
}
