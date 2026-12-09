import { choice, type Effect, type EffectInput, num } from "../engine/effect";
import type { Gpu, Surface } from "../engine/gpu/gpu";
import { TONED_SHADERS, tonedPicture } from "../engine/helpers/toned";
import { blur3 } from "../engine/grid";
import { mulberry32 } from "../engine/random";

// Water: the picture at the bottom of a sunlit pool. The light on a pool floor is a net of bright curved strands
// round darker cells, worked out once per seed into a 512-texel tile that repeats: two layers of cells on a torus,
// each warped by a few whole-period waves so the strands curve, bright where the two nearest cell points are almost
// equally far, brightest where three meet. The cells' own domes, smoothed, are the surface whose slope bends the
// picture. Pool reads the picture through those ripples (red and blue a touch apart), tints it toward aqua with
// Depth, and lights it with the net in linear light, so the net glows in the floor's own colour and leaves the
// shadows dark; some patches of the floor catch more of it than others. Light only lays the net over the picture.
// Ported from his `causticTile` and `drawWater` (effects.js at dd71277): his shipped code only, never the recipe in
// his research note.

const N = 512;
const TAU = Math.PI * 2;

/** The tile for a seed: per texel the net's light and the ripples' slope (x, y), four floats a texel. */
function causticTile(seed: number): Float32Array {
  const C = new Float32Array(N * N), Hh = new Float32Array(N * N), r = mulberry32(seed * 4099 + 7);
  const layer = (G: number, weight: number, amp: number, keep: boolean, sharp: number) => {
    const P = Float32Array.from({ length: G * G * 2 }, () => 0.15 + 0.7 * r());
    const waves = Array.from({ length: 6 }, () => [1 + Math.floor(r() * 3), Math.floor(r() * 5) - 2, r() * TAU]);
    // each wave's sine is sin(row angle + column angle): kept as tables of both, so a texel costs two products a wave
    const rowSin = new Float64Array(6 * N), rowCos = new Float64Array(6 * N), colSin = new Float64Array(6 * N), colCos = new Float64Array(6 * N);
    for (let w = 0; w < 6; w++) {
      const [a, b, phase] = waves[w];
      for (let i = 0; i < N; i++) {
        const t = i / N;
        // waves 0-2 bend across (a with v, b with u); waves 3-5 bend down (a with u, b with v)
        const rowAngle = w < 3 ? TAU * a * t + phase : TAU * b * t + phase, colAngle = w < 3 ? TAU * b * t : TAU * a * t;
        rowSin[w * N + i] = Math.sin(rowAngle);
        rowCos[w * N + i] = Math.cos(rowAngle);
        colSin[w * N + i] = Math.sin(colAngle);
        colCos[w * N + i] = Math.cos(colAngle);
      }
    }
    for (let y = 0; y < N; y++) {
      for (let x = 0; x < N; x++) {
        let wu = 0, ww = 0;
        for (let w = 0; w < 6; w++) {
          const s = rowSin[w * N + y] * colCos[w * N + x] + rowCos[w * N + y] * colSin[w * N + x];
          if (w < 3) wu += s;
          else ww += s;
        }
        const X = (x / N + (wu * amp) / 3) * G, Y = (y / N + (ww * amp) / 3) * G, cx = Math.floor(X), cy = Math.floor(Y);
        let f1 = 9, f2 = 9, f3 = 9;
        for (let j = -1; j <= 1; j++) {
          for (let i = -1; i <= 1; i++) {
            const gx = (((cx + i) % G) + G) % G, gy = (((cy + j) % G) + G) % G, o = (gy * G + gx) * 2;
            const d = (cx + i + P[o] - X) ** 2 + (cy + j + P[o + 1] - Y) ** 2;
            if (d < f1) {
              f3 = f2;
              f2 = f1;
              f1 = d;
            } else if (d < f2) {
              f3 = f2;
              f2 = d;
            } else if (d < f3) f3 = d;
          }
        }
        const k = y * N + x, s1 = Math.sqrt(f1), e = Math.sqrt(f2) - s1;
        const width = sharp * (0.7 + 0.3 * (Math.sin(wu * 2.1) + Math.cos(ww * 1.7))); // strands swell and thin along their length
        // a crisp strand in a faint glow, brightest where three cells meet
        C[k] += weight * (Math.exp(-e / Math.max(0.005, width)) + 0.1 * Math.exp(-e / (width * 3)) + 0.5 * Math.exp(-(Math.sqrt(f3) - s1) / (width * 1.8)));
        if (keep) Hh[k] = s1;
      }
    }
  };
  layer(5, 1, 0.075, true, 0.03);
  layer(9, 0.45, 0.1, false, 0.045);
  // the brightest strands to 1, the floor between them dark; strands brighter in some places than others
  const p = Float32Array.from(C).sort()[Math.floor(N * N * 0.995)] || 1, a = r() * TAU, b = r() * TAU;
  const tile = new Float32Array(N * N * 4);
  for (let y = 0, k = 0; y < N; y++) {
    for (let x = 0; x < N; x++, k++) {
      const u = (x / N) * TAU, v = (y / N) * TAU;
      tile[k * 4] = Math.min(1.25, C[k] / p) ** 1.8 * (0.35 + 0.65 * (0.5 + 0.25 * Math.sin(2 * u + v + a) + 0.25 * Math.sin(u - 3 * v + b)));
    }
  }
  // the domes smoothed with the tile wrapped round them, so the slope has no seam where the tile repeats
  const pad = 32, NP = N + 2 * pad, Hp = new Float32Array(NP * NP);
  for (let y = 0; y < NP; y++) for (let x = 0; x < NP; x++) Hp[y * NP + x] = Hh[((y - pad) & (N - 1)) * N + ((x - pad) & (N - 1))];
  const Bp = blur3(Hp, NP, NP, 10), B = (x: number, y: number) => Bp[(((y & (N - 1)) + pad) * NP) + (x & (N - 1)) + pad];
  let most = 0;
  for (let y = 0, k = 0; y < N; y++) {
    for (let x = 0; x < N; x++, k++) {
      const gx = B(x + 1, y) - B(x - 1, y), gy = B(x, y + 1) - B(x, y - 1);
      tile[k * 4 + 1] = gx;
      tile[k * 4 + 2] = gy;
      most = Math.max(most, Math.abs(gx), Math.abs(gy));
    }
  }
  for (let k = 0; k < N * N; k++) {
    tile[k * 4 + 1] /= most || 1;
    tile[k * 4 + 2] /= most || 1;
  }
  return tile;
}

const tiles = new Map<number, Float32Array>();
function tileFor(seed: number): Float32Array {
  let tile = tiles.get(seed);
  if (!tile) {
    tiles.set(seed, (tile = causticTile(seed)));
    if (tiles.size > 3) tiles.delete(tiles.keys().next().value!);
  }
  return tile;
}

const WATER = `
uniform sampler2D u_pic;
uniform sampler2D u_tile;
uniform sampler2D u_noise;
uniform vec2 u_full;
uniform float u_q;
uniform float u_bend;
uniform float u_sp;
uniform vec3 u_tint;
uniform vec3 u_haze;
uniform vec3 u_sun;
uniform vec3 u_glint;
uniform float u_dim;
uniform float u_fq;
uniform float u_seed;
// the tile read between its texels, wrapping
vec3 tile(vec2 f) {
  vec2 fl = floor(f), t = f - fl;
  ivec2 a = ivec2(fl) & 511, b = (ivec2(fl) + 1) & 511;
  vec3 c00 = texelFetch(u_tile, a, 0).rgb, c10 = texelFetch(u_tile, ivec2(b.x, a.y), 0).rgb;
  vec3 c01 = texelFetch(u_tile, ivec2(a.x, b.y), 0).rgb, c11 = texelFetch(u_tile, b, 0).rgb;
  return mix(mix(c00, c10, t.x), mix(c01, c11, t.x), t.y);
}
// the picture's byte at a point (pixel centres at whole numbers), as linear light
float linear(vec2 X, int ch) {
  float v = floor(textureLod(u_pic, (X + 0.5) / u_full, 0.0)[ch] * 255.0 + 1e-3) / 255.0;
  return v <= 0.04045 ? v / 12.92 : pow((v + 0.055) / 1.055, 2.4);
}
// linear light to sRGB, in 4096 steps as his table
float srgb(float v) {
  float s = (v >= 1.0 ? 4096.0 : v > 0.0 ? floor(v * 4096.0) : 0.0) / 4096.0;
  return s <= 0.0031308 ? 12.92 * s : 1.055 * pow(s, 1.0 / 2.4) - 0.055;
}
void main() {
  vec2 X = gl_FragCoord.xy * u_full / u_size - 0.5, f = vec2(X.x, X.y * 1.18) * u_q; // the net a little longer down the frame
  vec2 d = u_bend > 0.0 ? tile(f).gb * u_bend : vec2(0.0);
  vec2 cf = f + d * u_q * 0.3, u = d.x != 0.0 || d.y != 0.0 ? d / (abs(d.x) + abs(d.y) + 1e-6) : vec2(0.0);
  float c = tile(cf).r, cr = tile(cf + vec2(0.7, 0.35)).r, cb = tile(cf - vec2(0.7, 0.35)).r; // the strands split a little into colour
  vec3 L = vec3(linear(X + d + u * u_sp, 0), linear(X + d, 1), linear(X + d - u * u_sp, 2));
  // some patches of the floor catch the focused light, others hardly any; a white sky is not burnt into a net
  float fo = (0.2 + 1.1 * smooth01(0.22, 0.78, vnoise(u_noise, vec2(X.x * u_fq + u_seed, X.y * u_fq * 1.3)))) * (1.0 - 0.5 * dot(LUMA, L));
  vec3 net = vec3(cr, c, cb), o = L * u_tint * (u_dim + net * fo * u_sun) + u_haze + net * net * fo * u_glint;
  o_col = vec4(srgb(o.r), srgb(o.g), srgb(o.b), 1.0);
}`;

function render(gpu: Gpu, input: EffectInput): Surface {
  const { width: W, height: H } = input.full, { values } = input, pool = choice(values, "kind") !== "light";
  const amount = num(values, "amount"), depth = pool ? num(values, "depth") : 0, bendSetting = num(values, "bend");
  const aqua = [0.18, 0.62, 0.72], sun = [1, 0.97, 0.88].map((v) => v * amount * 2.6); // water takes red first; the deep end glows teal
  const tile = gpu.upload(N, N, "rgba32f", tileFor(input.seed));
  const pic = tonedPicture(gpu, input);
  const out = gpu.target(input.size.width, input.size.height);
  gpu.draw(WATER, out, {
    u_pic: pic,
    u_tile: tile,
    u_noise: gpu.noise,
    u_full: [W, H],
    u_q: N / (H / (0.5 + 1.5 * num(values, "scale"))),
    u_bend: pool ? (bendSetting * H) / 22 : 0,
    u_sp: pool ? 0.6 + 2.4 * bendSetting : 0,
    u_tint: aqua.map((a) => 1 - depth * (1 - a)),
    u_haze: [0.004, 0.05, 0.065].map((v) => v * depth),
    u_sun: sun,
    u_glint: sun.map((v) => v * 0.07),
    u_dim: 1 - amount * 0.45, // the light gathered into the strands is taken from the cells
    u_fq: 2.4 / Math.max(W, H),
    u_seed: input.seed,
  });
  gpu.release(pic, tile);
  return out;
}

const water: Effect = { shaders: [...TONED_SHADERS, WATER], render };

export default water;
