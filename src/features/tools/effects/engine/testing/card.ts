import { valueNoise } from "../random";

// The tests' picture: a small made-up scene (sky, sun, hills, a red disc, fine stripes, a grey ramp, a little
// texture), the same bytes every time, so stored results never depend on a photo or its licence. Pure, so the Safari
// check's page makes it too.

export const CARD = { width: 192, height: 128 } as const;

export function cardPixels(): Uint8Array {
  const { width: W, height: H } = CARD, px = new Uint8Array(W * H * 4);
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const u = x / W, v = y / H;
      let c = [40 + 120 * v, 90 + 110 * v, 200 + 40 * v]; // sky, lighter toward the hills
      const sun = Math.hypot(x - 0.72 * W, y - 0.28 * H) / (0.1 * H);
      if (sun < 1.3) c = c.map((s, i) => s + ([255, 240, 190][i] - s) * Math.min(1, Math.max(0, 1.3 - sun) / 0.3));
      if (v > 0.55 + 0.08 * Math.sin(u * 7)) c = [30 + 40 * u, 90 + 30 * v, 40]; // hills
      if (Math.hypot(x - 0.3 * W, y - 0.6 * H) < 0.14 * H) c = [205, 40, 45]; // a red disc
      if (u > 0.52 && u < 0.62 && v > 0.62 && v < 0.86) c = Math.floor(x / 2) % 2 ? [245, 245, 240] : [20, 20, 25]; // fine stripes
      if (v > 0.88) c = [255 * u, 255 * u, 255 * u]; // a grey ramp
      const t = (valueNoise(x / 6, y / 6) - 0.5) * 16; // a little texture
      const k = (y * W + x) * 4;
      px[k] = Math.max(0, Math.min(255, Math.round(c[0] + t)));
      px[k + 1] = Math.max(0, Math.min(255, Math.round(c[1] + t)));
      px[k + 2] = Math.max(0, Math.min(255, Math.round(c[2] + t)));
      px[k + 3] = 255;
    }
  }
  return px;
}

