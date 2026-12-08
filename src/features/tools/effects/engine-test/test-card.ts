/*
 * THROWAWAY: Image Effects ticket 03, the engine test. Ticket 04 deletes this folder.
 *
 * A made-up landscape drawn by code at any size, the same on every device: soft gradients, a bright sun, hard
 * edges with fine windows, fine stripes and a speckled field, so each effect has the kinds of detail it meets in
 * a photo. Nothing is loaded, so the test needs no picture from storage.
 */
import { hash } from "./cpu";

const mix = (a: number, b: number, t: number) => a + (b - a) * t;
const sstep = (a: number, b: number, v: number) => {
  const t = Math.max(0, Math.min(1, (v - a) / (b - a)));
  return t * t * (3 - 2 * t);
};
function valueNoise(x: number, y: number, seed: number) {
  const xi = Math.floor(x), yi = Math.floor(y), u = x - xi, v = y - yi, su = u * u * (3 - 2 * u), sv = v * v * (3 - 2 * v);
  const a = hash(xi, yi, seed), b = hash(xi + 1, yi, seed), c = hash(xi, yi + 1, seed), d = hash(xi + 1, yi + 1, seed);
  return a + (b - a) * su + (c - a) * sv + (a - b - c + d) * su * sv;
}

/** RGBA bytes of the test landscape at W × H. */
export function testCard(W: number, H: number): Uint8ClampedArray {
  const out = new Uint8ClampedArray(W * H * 4), a = W / H;
  for (let y = 0; y < H; y++) {
    const v = (y + 0.5) / H;
    // the sky: deep blue at the top to a warm haze at the horizon
    const sk = sstep(0.05, 0.62, v), skyR = mix(32, 250, sk ** 1.6), skyG = mix(58, 170, sk ** 1.3), skyB = mix(130, 120, sk);
    for (let x = 0, o = y * W * 4; x < W; x++, o += 4) {
      const u = (x + 0.5) / W, ux = u * a;
      let r = skyR, g = skyG, b = skyB;
      // the sun and its glow
      const ds = Math.hypot(ux - 0.7 * a, v - 0.33), glow = Math.exp(-ds * 9) * 0.9;
      r += (255 - r) * glow; g += (236 - g) * glow * 0.9; b += (190 - b) * glow * 0.6;
      if (ds < 0.075) { const e = sstep(0.075, 0.07, ds); r = mix(r, 255, e); g = mix(g, 248, e); b = mix(b, 220, e); }
      // two ridges of hills, the far one hazy
      const far = 0.5 + 0.05 * Math.sin(ux * 6.3 + 1.2) + 0.025 * Math.sin(ux * 17.1 + 0.4) + 0.012 * (valueNoise(ux * 40, 3, 11) - 0.5);
      if (v > far) { const h = sstep(far, far + 0.004, v); r = mix(r, 150, h); g = mix(g, 118, h); b = mix(b, 150, h); }
      const near = 0.6 + 0.04 * Math.sin(ux * 4.1 + 2.5) + 0.02 * Math.sin(ux * 11.7) + 0.01 * (valueNoise(ux * 60, 7, 5) - 0.5);
      if (v > near) { const h = sstep(near, near + 0.003, v), n = valueNoise(ux * 90, v * 90, 3); r = mix(r, 70 + 30 * n, h); g = mix(g, 92 + 40 * n, h); b = mix(b, 80 + 20 * n, h); }
      // the field: rows of crops in perspective, speckled with flowers
      if (v > 0.7) {
        const depth = (v - 0.7) / 0.3, rowsAt = Math.sin((1 / (depth + 0.05)) * 9) * 0.5 + 0.5, n = valueNoise(ux * 200, v * 260, 9);
        r = 60 + 50 * rowsAt + 40 * n; g = 110 + 60 * rowsAt + 30 * n; b = 40 + 20 * n;
        const f = hash(Math.floor(ux * 260), Math.floor(v * 200), 21);
        if (f > 0.93) { r = 230; g = 60 + 80 * f; b = 90; }
      }
      // a tower with lit windows: hard edges and fine detail
      if (u > 0.14 && u < 0.27 && v > 0.36 && v < 0.82) {
        r = 34; g = 32; b = 44;
        const wx = ((u - 0.14) / 0.13) * 6, wy = ((v - 0.38) / 0.4) * 14, fx = wx - Math.floor(wx), fy = wy - Math.floor(wy);
        if (v > 0.38 && v < 0.78 && fx > 0.25 && fx < 0.75 && fy > 0.3 && fy < 0.8 && hash(Math.floor(wx), Math.floor(wy), 4) > 0.35) { r = 255; g = 214; b = 130; }
      }
      // a sign of fine stripes, the hardest case for screens and grids
      if (u > 0.82 && u < 0.95 && v > 0.62 && v < 0.74) {
        const st = Math.sin((u - 0.82) * W * 0.9) > 0 ? 1 : 0;
        r = 240 * st + 20; g = 240 * st + 20; b = 240 * st + 30;
      }
      out[o] = r; out[o + 1] = g; out[o + 2] = b; out[o + 3] = 255;
    }
  }
  return out;
}
