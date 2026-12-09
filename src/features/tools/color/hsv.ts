import { hexToSrgb } from "./oklab";

// The colour picker's own coordinates: hue 0..360 along its strip, saturation (0..1, left to right) and
// brightness (0..1, bottom to top) across its square. sRGB, as a picker's square is everywhere.

export type Hsv = readonly [hue: number, saturation: number, value: number];

const byte = (v: number) => Math.round(Math.min(1, Math.max(0, v)) * 255).toString(16).padStart(2, "0");

export function hsvToHex([h, s, v]: Hsv): string {
  const channel = (n: number) => {
    const k = (n + h / 60) % 6;
    return v - v * s * Math.max(0, Math.min(k, 4 - k, 1));
  };
  return `#${byte(channel(5))}${byte(channel(3))}${byte(channel(1))}`;
}

/** A hex colour's place in the picker; `hue` keeps the strip where it was for a grey, which has none. */
export function hexToHsv(hex: string, hue = 0): Hsv {
  const [r, g, b] = hexToSrgb(hex) ?? [0, 0, 0];
  const max = Math.max(r, g, b);
  const d = max - Math.min(r, g, b);
  if (!d) return [hue, 0, max];
  const h = max === r ? ((g - b) / d) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return [(h * 60 + 360) % 360, d / max, max];
}
