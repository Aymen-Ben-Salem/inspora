import { choice, type Effect, num } from "../engine/effect";
import { blur, tunedColours } from "../engine/grid";
import { LINEAR } from "../engine/helpers/oklab";
import { readGrid } from "../engine/helpers/read";
import { mulberry32 } from "../engine/random";

// LED wall: an LED wall up close, every cell a glowing lens in the picture's colours or one colour, the unlit ones
// still showing as dark lenses on the housing. Ported from his `drawLED` with its Nov 29 fix (effects.js at dd71277):
// each cell's light carries local contrast in linear light, so a pale subject on a pale ground stays apart; the wall
// is exposed for the share of it the lenses cover; and bright centres roll off softly rather than clip. The cells'
// light is worked out on the CPU (a small grid); the lenses are drawn on the GPU, each pixel from its own cell.

/** Each cell's emitted light, linear RGB (may pass 1: the lens's hot centre rolls it off), four floats a cell. */
export function emitters(grid: Uint8Array, cols: number, rows: number, tone: { contrast: number; light: number; invert: boolean }, one: readonly number[] | null, exposure: number, seed: number): Float32Array {
  const n = cols * rows, px = tunedColours(grid, tone), E = new Float32Array(n * 4), random = mulberry32(seed * 31 + 5), L = new Float32Array(n);
  for (let i = 0; i < n; i++) L[i] = 0.2126 * LINEAR[px[i * 3] | 0] + 0.7152 * LINEAR[px[i * 3 + 1] | 0] + 0.0722 * LINEAR[px[i * 3 + 2] | 0];
  // local contrast: each cell against a wide blur of the wall round it
  const r = Math.max(1, Math.round(Math.min(cols, rows) * 0.07)), B = blur(blur(L, cols, rows, r), cols, rows, r);
  const inkLight = one ? 0.2126 * one[0] + 0.7152 * one[1] + 0.0722 * one[2] || 1 : 1;
  for (let i = 0; i < n; i++) {
    const l = L[i], jitter = 0.94 + 0.12 * random(), lc = Math.max(0, l + 0.65 * (l - B[i])), gain = l > 1e-4 ? Math.min(1.8, Math.max(0.35, lc / l)) : 1;
    if (one) {
      // one colour of LED, its light following the picture
      const v = Math.min(1.6, (lc / Math.max(0.05, inkLight)) * 1.25) * jitter;
      for (let c = 0; c < 3; c++) E[i * 4 + c] = one[c] * v;
    } else {
      // emitters are purer than a photo's colours
      for (let c = 0; c < 3; c++) E[i * 4 + c] = Math.max(0, l + (LINEAR[px[i * 3 + c] | 0] - l) * 1.3) * 1.15 * jitter * gain * exposure;
    }
    E[i * 4 + 3] = 1;
  }
  return E;
}

const LENSES = `
uniform sampler2D u_light;
uniform vec2 u_full;
uniform float u_r;      // the lens's radius, full-size pixels
uniform float u_halo;
uniform bool u_square;
uniform vec3 u_housing; // linear
uniform vec3 u_lens;    // the unlit lens, linear
uniform float u_spec;
const float KNEE = 0.72, TOP = 1.25;
float roll(float v) { return v <= KNEE ? v : KNEE + (TOP - KNEE) * (1.0 - exp(-(v - KNEE) / (TOP - KNEE))); }
float toSrgb(float v) { v = clamp(v, 0.0, 1.0); return v <= 0.0031308 ? v * 12.92 : 1.055 * pow(v, 1.0 / 2.4) - 0.055; }
// the wall at a full-size point: linear light
vec3 wall(vec2 P) {
  ivec2 grid = textureSize(u_light, 0);
  vec2 cell = u_full / vec2(grid), f = P / cell;
  ivec2 c = min(ivec2(f), grid - 1);
  vec2 uv = (f - vec2(c) - 0.5) * cell;
  float r2 = u_square ? sqrt(uv.x * uv.x * uv.x * uv.x + uv.y * uv.y * uv.y * uv.y) : dot(uv, uv);
  float reach = u_r + u_halo * 2.5;
  if (r2 >= reach * reach) return u_housing;
  float d = sqrt(r2), t = min(1.0, d / u_r), cov = clamp(u_r - d + 0.5, 0.0, 1.0), out_ = max(0.0, d - u_r);
  // a hot centre, the lens, a halo on the housing; the unlit lens a touch lighter toward its rim
  float lit = cov * (0.45 + 1.15 * pow(1.0 - t * t, 1.6)) + (1.0 - cov) * 0.22 * exp(-pow(out_ / u_halo, 2.0)) + 0.035 * exp(-out_ / (u_halo * 1.6));
  float off = cov * (0.6 + 0.4 * smooth01(0.55, 1.0, t));
  vec2 s = uv - vec2(-0.32, -0.38) * u_r; // the reflection sits up and to the left on the lens
  float spec = cov * u_spec * exp(-dot(s, s) / pow(0.2 * u_r, 2.0));
  vec3 e = texelFetch(u_light, c, 0).rgb * lit;
  vec3 col = vec3(roll(e.r), roll(e.g), roll(e.b)) + u_housing + (u_lens - u_housing) * off + spec;
  float m = max(col.r, max(col.g, col.b));
  if (m > 1.0) col = col / m + (1.0 - col / m) * min(1.0, (m - 1.0) * 0.7); // past full, the colour burns toward white
  return col;
}
void main() {
  vec2 k = u_full / u_size, P = gl_FragCoord.xy * k;
  vec3 col;
  // a pixel standing for several full-size ones (a draft) averages four points of its footprint
  if (k.x > 1.0 || k.y > 1.0) col = 0.25 * (wall(P + k * vec2(-0.25, -0.25)) + wall(P + k * vec2(0.25, -0.25)) + wall(P + k * vec2(-0.25, 0.25)) + wall(P + k * vec2(0.25, 0.25)));
  else col = wall(P);
  o_col = vec4(toSrgb(col.r), toSrgb(col.g), toSrgb(col.b), 1.0);
}`;

const lin = (c: readonly number[]) => c.map((v) => LINEAR[Math.round(v)]);

const ledEffect: Effect = {
  shaders: [LENSES],
  render(gpu, input) {
    const { width: W, height: H } = input.full, { values, colours, tone } = input;
    const rows = Math.max(4, Math.round(num(values, "detail"))), cols = Math.max(4, Math.round((rows * W) / H)), cw = W / cols, ch = H / rows;
    const square = choice(values, "shape") === "square", R = (Math.min(cw, ch) / 2) * num(values, "size");
    // the wall exposed part way to the light it would give with no gaps between the lenses
    const fill = Math.min(1, ((square ? 4 : Math.PI) * R * R) / (cw * ch)), exposure = Math.min(1.7, 1 + (1 / Math.max(0.25, fill) - 1) * 0.4);
    const E = emitters(readGrid(gpu, input.source, cols, rows), cols, rows, tone, colours.original ? null : lin(colours.ink), exposure, input.seed);
    const light = gpu.upload(cols, rows, "rgba32f", E), out = gpu.target(input.size.width, input.size.height);
    const off = num(values, "off"), housing = lin(colours.paper);
    gpu.draw(LENSES, out, {
      u_light: light,
      u_full: [W, H],
      u_r: R,
      u_halo: Math.min(cw, ch) * 0.16,
      u_square: square,
      u_housing: housing,
      u_lens: housing.map((v) => v * 0.6 + 0.012 + 0.05 * off * off), // the unlit lens: darker plastic, lifted by Unlit
      u_spec: 0.18 * off,
    });
    gpu.release(light);
    return out;
  },
};

export default ledEffect;
