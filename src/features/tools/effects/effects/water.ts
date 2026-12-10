import { choice, type Effect, type EffectInput, num } from "../engine/effect";
import type { Gpu, Surface } from "../engine/gpu/gpu";
import { TONED_SHADERS, tonedPicture } from "../engine/helpers/toned";
import { blur3 } from "../engine/gpu/passes";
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
const PAD = 32;
const TAU = Math.PI * 2;

/**
 * Per texel of the tile, with PAD texels more a side that wrap round it: the net's light (r), and the slope across
 * (g) and down (b) of the first layer's domes, its distance to the nearest cell point, from texel to texel either
 * side. Two layers of cells on the torus, each warped by six whole-period waves (a, b and phase in turns, u_waves),
 * their points a texel each (u_points), and u_layer their cells across, weight, wave swing and strand width. The
 * slopes are smoothed after, which gives what smoothing the domes and taking their slope would, and they are taken
 * here in full precision, so a device that can't draw into floats loses little: there u_code scales the light into
 * 0..1 and centres the slopes on a half (with float targets it is 1, 0, 1, which keeps them as they are).
 */
const NET = `
uniform sampler2D u_points1;
uniform sampler2D u_points2;
uniform vec3 u_waves1[6];
uniform vec3 u_waves2[6];
uniform vec4 u_layer1;
uniform vec4 u_layer2;
uniform vec3 u_code; // the light's scale, the slopes' middle and scale
const float TAU = 6.283185307179586;
// a layer's cells at t, warped by its waves (waves 0-2 bend across, 3-5 down), and how far they bend
vec2 warped(vec2 t, vec3 w[6], vec4 L, out vec2 bend) {
  bend = vec2(0.0);
  for (int k = 0; k < 3; k++) bend.x += sin(TAU * fract(w[k].x * t.y + w[k].y * t.x + w[k].z));
  for (int k = 3; k < 6; k++) bend.y += sin(TAU * fract(w[k].y * t.y + w[k].x * t.x + w[k].z));
  return (t + bend * L.z / 3.0) * L.x;
}
// the distances from X to its three nearest cell points, kept sorted without branches: Chrome's Direct3D 11
// compiler can mangle a value set conditionally in a loop (see glass.ts)
vec3 nearest(vec2 X, sampler2D points, int g) {
  vec2 c = floor(X);
  float f1 = 9.0, f2 = 9.0, f3 = 9.0;
  for (int j = -1; j <= 1; j++) for (int i = -1; i <= 1; i++) {
    ivec2 k = ivec2(c) + ivec2(i, j);
    vec2 d = vec2(k) + texelFetch(points, (k + 4 * g) % g, 0).rg - X;
    float dd = dot(d, d);
    f3 = min(f3, max(f2, dd));
    f2 = min(f2, max(f1, dd));
    f1 = min(f1, dd);
  }
  return sqrt(vec3(f1, f2, f3));
}
// a layer's strands: crisp in a faint glow, brightest where three cells meet, swelling and thinning along their length
float strands(vec2 t, sampler2D points, vec3 w[6], vec4 L) {
  vec2 bend;
  vec3 f = nearest(warped(t, w, L, bend), points, int(L.x));
  float e = f.y - f.x, width = L.w * (0.7 + 0.3 * (sin(bend.x * 2.1) + cos(bend.y * 1.7)));
  return L.y * (exp(-e / max(0.005, width)) + 0.1 * exp(-e / (width * 3.0)) + 0.5 * exp(-(f.z - f.x) / (width * 1.8)));
}
float dome(vec2 t) {
  vec2 bend;
  return nearest(warped(t, u_waves1, u_layer1, bend), u_points1, int(u_layer1.x)).x;
}
void main() {
  vec2 t = (floor(gl_FragCoord.xy) - ${PAD}.0) / ${N}.0, a = vec2(1.0 / ${N}.0, 0.0);
  float c = strands(t, u_points1, u_waves1, u_layer1) + strands(t, u_points2, u_waves2, u_layer2);
  vec2 slope = vec2(dome(t + a) - dome(t - a), dome(t + a.yx) - dome(t - a.yx));
  o_col = vec4(c * u_code.x, u_code.y + slope * u_code.z, 1.0);
}`;

/** The k-th smallest of `v`, rearranging it, as sorting it and indexing would give. */
function kth(v: Float32Array, k: number): number {
  let lo = 0, hi = v.length - 1;
  while (lo < hi) {
    const pivot = v[(lo + hi) >> 1];
    let i = lo, j = hi;
    while (i <= j) {
      while (v[i] < pivot) i++;
      while (v[j] > pivot) j--;
      if (i <= j) {
        const t = v[i];
        v[i++] = v[j];
        v[j--] = t;
      }
    }
    if (k <= j) hi = j;
    else if (k >= i) lo = i;
    else return v[k];
  }
  return v[k];
}

/**
 * The tile for a seed: per texel the net's light and the ripples' slope (x, y), four floats a texel. The cells, the
 * strands, their slopes and the smoothing are GPU passes, read back once; the CPU takes only the strands' 99.5th
 * percentile and the steepest slope, which scale them, and lays out the tile. His worked every texel out on the CPU, a
 * tenth of a second a seed, which held a drag of the Water slider to 7 drafts a second.
 */
function causticTile(gpu: Gpu, seed: number): Float32Array {
  const r = mulberry32(seed * 4099 + 7), f = gpu.float, S = N + 2 * PAD;
  const code = f === "rgba8" ? [0.4, 0.5, 10] : [1, 0, 1], unit = f === "rgba8" ? 1 / 255 : 1; // see NET
  const layer = (g: number) => {
    const points = new Float32Array(g * g * 4);
    for (let k = 0; k < g * g; k++) points.set([0.15 + 0.7 * r(), 0.15 + 0.7 * r()], k * 4);
    const waves = new Float32Array(18);
    for (let w = 0; w < 6; w++) waves.set([1 + Math.floor(r() * 3), Math.floor(r() * 5) - 2, r()], w * 3); // the phase in turns
    return { points: gpu.upload(g, g, "rgba32f", points), waves };
  };
  const l1 = layer(5), l2 = layer(9), a = r() * TAU, b = r() * TAU;
  const net = gpu.target(S, S, f);
  gpu.draw(NET, net, {
    u_points1: l1.points,
    u_points2: l2.points,
    u_waves1: l1.waves,
    u_waves2: l2.waves,
    u_layer1: [5, 1, 0.075, 0.03],
    u_layer2: [9, 0.45, 0.1, 0.045],
    u_code: code,
  });
  // the slopes smoothed, reaching 30 texels (within the wrapped edge), and the light kept as it is
  const smooth = blur3(gpu, net, [0, 10, 10, 0]);
  const back = gpu.read(smooth);
  gpu.release(l1.points, l2.points, net, smooth);
  const light = new Float32Array(N * N), slope = new Float32Array(N * N * 2);
  let most = 0;
  for (let y = 0, k = 0; y < N; y++) {
    for (let x = 0; x < N; x++, k++) {
      const i = ((y + PAD) * S + x + PAD) * 4;
      light[k] = (back[i] * unit) / code[0];
      for (let j = 0; j < 2; j++) most = Math.max(most, Math.abs((slope[k * 2 + j] = (back[i + 1 + j] * unit - code[1]) / code[2])));
    }
  }
  // the brightest strands to 1, the floor between them dark; strands brighter in some patches than others, the
  // patches sin(2u + v + a) and sin(u - 3v + b) each a column's part times a row's: four products a texel, not two sines
  const p = kth(Float32Array.from(light), Math.floor(N * N * 0.995)) || 1, tile = new Float32Array(N * N * 4);
  const across = new Float64Array(N * 4), down = new Float64Array(N * 4);
  for (let i = 0; i < N; i++) {
    const w = (i / N) * TAU;
    across.set([Math.sin(2 * w), Math.cos(2 * w), Math.sin(w), Math.cos(w)], i * 4);
    down.set([Math.cos(w + a), Math.sin(w + a), Math.cos(b - 3 * w), Math.sin(b - 3 * w)], i * 4);
  }
  for (let y = 0, k = 0; y < N; y++) {
    for (let x = 0; x < N; x++, k++) {
      const a4 = x * 4, d4 = y * 4; // the column's parts in across, the row's in down
      const patch = 0.5 + 0.25 * (across[a4] * down[d4] + across[a4 + 1] * down[d4 + 1]) + 0.25 * (across[a4 + 2] * down[d4 + 2] + across[a4 + 3] * down[d4 + 3]);
      tile[k * 4] = Math.min(1.25, light[k] / p) ** 1.8 * (0.35 + 0.65 * patch);
      tile[k * 4 + 1] = slope[k * 2] / (most || 1);
      tile[k * 4 + 2] = slope[k * 2 + 1] / (most || 1);
    }
  }
  return tile;
}

const tiles = new Map<number, Float32Array>();
function tileFor(gpu: Gpu, seed: number): Float32Array {
  let tile = tiles.get(seed);
  if (!tile) {
    tiles.set(seed, (tile = causticTile(gpu, seed)));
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
  const tile = gpu.upload(N, N, "rgba32f", tileFor(gpu, input.seed));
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

const water: Effect = { shaders: [...TONED_SHADERS, NET, WATER], render };

export default water;
