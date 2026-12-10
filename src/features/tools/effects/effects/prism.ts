import { type Effect, type EffectInput, num } from "../engine/effect";
import type { Gpu, Surface } from "../engine/gpu/gpu";
import { boxBlur } from "../engine/gpu/passes";
import { oklabOfBytes } from "../engine/helpers/oklab";
import { readGrid } from "../engine/helpers/read";
import { TONED_SHADERS, tonedPicture } from "../engine/helpers/toned";
import { blur3 } from "../engine/grid";
import { mulberry32 } from "../engine/random";

// Prism lens: the picture seen through a cut crystal. Round a sharp middle the frame splits into wedge-shaped shards,
// each a slightly different copy (shrunk, turned and lit by its own amount) streaming outward, red and blue parting
// toward the edges (Rainbow), and Streak smears the picture out from the middle first. The crystal sits on the
// picture's subject (where it differs most from its edge ring), Across and Down moving it from there; each shard's
// light step fades on plain areas (a sky, a studio wall) and keeps its full step on texture; a cut blends its two
// shards over a pixel or two. Ported from his `drawPrism` at its final version (the Nov 29 fix, effects.js at dd71277).

const MAX_SHARDS = 64;

const STREAK = `
uniform sampler2D u_pic;
uniform vec2 u_full;
uniform vec2 u_c;
uniform float u_zl;
void main() { // the mean of ten copies, each scaled a little more round the crystal
  vec2 X = gl_FragCoord.xy * u_full / u_size;
  vec3 s = vec3(0.0);
  for (int i = 0; i < 10; i++) s += textureLod(u_pic, (u_c + (X - u_c) / (1.0 + float(i) / 9.0 * u_zl)) / u_full, 0.0).rgb;
  o_col = vec4(s / 10.0, 1.0);
}`;

const PRISM = `
uniform sampler2D u_pic;
uniform sampler2D u_streak;
uniform sampler2D u_texture;
uniform vec2 u_full;
uniform vec2 u_c;
uniform int u_n;
uniform vec4 u_shard[${MAX_SHARDS}];
uniform float u_rot;
uniform vec3 u_focus;
uniform float u_e0;
uniform float u_bw;
uniform float u_spread;
uniform vec2 u_grid;
const float TAU = 6.283185307179586;
vec3 streak(vec2 P) { return textureLod(u_streak, P / u_full, 0.0).rgb * 255.0; }
// a shard's copy (u_shard: its scale, turn, light and where its cut sits), read from the streaked picture
vec3 shard(int k, vec2 d, float f, float tex) {
  vec4 s = u_shard[k];
  float g = 1.0 - u_spread * f * (0.03 + 0.22 * s.x), a = s.y * u_spread * f * 0.14, e = u_e0 * f;
  float b = 1.0 + s.z * 0.1 * f * u_spread * (0.4 + 0.6 * tex);
  vec2 E = vec2(d.x - d.y * a, d.y + d.x * a) * g;
  return vec3(streak(u_c + E * (1.0 - e)).r, streak(u_c + E).g, streak(u_c + E * (1.0 + e)).b) * b;
}
void main() {
  vec2 X = gl_FragCoord.xy * u_full / u_size, d = X - u_c;
  vec3 D = texelFetch(u_pic, ivec2(gl_FragCoord.xy), 0).rgb * 255.0;
  float rad = length(d), f = smooth01(u_focus.x, u_focus.x + u_focus.y, rad / u_focus.z);
  if (f <= 0.002) { o_col = vec4(D / 255.0, 1.0); return; }
  float tt = (d.x == 0.0 && d.y == 0.0 ? 0.0 : atan(d.y, d.x)) / TAU + u_rot;
  tt -= floor(tt);
  float u = tt * float(u_n), k0 = floor(u), fr = u - k0;
  int kk = int(k0) % u_n, kn = (kk + 1) % u_n, kp = (kk + u_n - 1) % u_n, k = kk;
  float lo = fr - u_shard[kk].w, hi = 1.0 + u_shard[kn].w - fr;
  if (lo < 0.0) k = kp;
  else if (hi < 0.0) k = kn;
  // the nearest cut and the shard across it, by the distance in pixels along the arc
  float al = rad * TAU / float(u_n), dLo = abs(lo) * al, dHi = abs(hi) * al, dc = min(dLo, dHi);
  int other = dLo < dHi ? (lo < 0.0 ? kk : kp) : (hi < 0.0 ? kk : kn);
  float tex = textureLod(u_texture, (X - 0.5) / 4.0 / u_grid, 0.0).r;
  vec3 c = shard(k, d, f, tex);
  if (dc < u_bw) c = mix(c, shard(other, d, f, tex), 0.5 * (1.0 - dc / u_bw));
  o_col = vec4(clamp(D + (c - D) * f, 0.0, 255.0) / 255.0, 1.0);
}`;

/** Where the crystal sits by default (fractions of the frame): where the picture differs most from its edge ring, the middle favoured. */
function aimOf(grid: Uint8Array, w: number, h: number): [number, number] {
  const n = w * h, L = new Float32Array(n), A = new Float32Array(n), B = new Float32Array(n);
  for (let k = 0; k < n; k++) [L[k], A[k], B[k]] = oklabOfBytes(grid[k * 4], grid[k * 4 + 1], grid[k * 4 + 2]);
  const ring = Math.max(1, Math.round(h * 0.08));
  let rl = 0, ra = 0, rb = 0, rn = 0;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (x >= ring && x < w - ring && y >= ring && y < h - ring) continue;
      const k = y * w + x;
      rl += L[k];
      ra += A[k];
      rb += B[k];
      rn++;
    }
  }
  rl /= rn;
  ra /= rn;
  rb /= rn;
  const b1 = blur3(L, w, h, 1), b2 = blur3(L, w, h, 6), S = new Float32Array(n);
  for (let y = 0, k = 0; y < h; y++) {
    for (let x = 0; x < w; x++, k++) {
      const dx = x / (w - 1) - 0.5, dy = y / (h - 1) - 0.5;
      S[k] = (Math.abs(b1[k] - rl) + Math.hypot(A[k] - ra, B[k] - rb) * 2 + Math.abs(b1[k] - b2[k]) * 2) * (1 - 1.2 * (dx * dx + dy * dy));
    }
  }
  const Sm = blur3(S, w, h, 2), th = Float32Array.from(Sm).sort()[Math.floor(n * 0.85)];
  let sx = 0, sy = 0, sw = 0;
  for (let y = 0, k = 0; y < h; y++) {
    for (let x = 0; x < w; x++, k++) {
      const v = Sm[k] - th;
      if (v > 0) {
        sx += v * (x + 0.5);
        sy += v * (y + 0.5);
        sw += v;
      }
    }
  }
  return sw > 0 ? [sx / sw / w, sy / sw / h] : [0.5, 0.5];
}

// the light of the toned picture's pixel (in bytes, as it is kept) at every fourth column and row of the full render
const POINTS = `
uniform sampler2D u_pic;
uniform vec2 u_full;
void main() {
  vec3 c = floor(textureLod(u_pic, (min(floor(gl_FragCoord.xy) * 4.0, u_full - 1.0) + 0.5) / u_full, 0.0).rgb * 255.0 + 0.5) / 255.0;
  o_col = vec4(dot(c, LUMA), 0.0, 0.0, 1.0);
}`;

/** How far each point's light lies from the light round it. */
const DEVIATION = `
uniform sampler2D u_light;
uniform sampler2D u_mean;
void main() {
  ivec2 p = ivec2(gl_FragCoord.xy);
  o_col = vec4(abs(texelFetch(u_light, p, 0).r - texelFetch(u_mean, p, 0).r), 0.0, 0.0, 1.0);
}`;

/** The spread of light, 0 (plain) to 1 (textured). */
const TEXTURE = `
uniform sampler2D u_spread;
void main() { o_col = vec4(smooth01(0.006, 0.045, texelFetch(u_spread, ivec2(gl_FragCoord.xy), 0).r), 0.0, 0.0, 1.0); }`;

/**
 * How textured the picture is round each point, 0 (plain) to 1, on a grid of 4-pixel cells of the full render: the
 * local spread of light over about 1.5% of the short side. His worked it out on the CPU; this is the same sums in
 * GPU passes, so nothing is read back.
 */
function textureOf(gpu: Gpu, input: EffectInput, pic: Surface): Surface {
  const { width: W, height: H } = input.full, w = Math.ceil(W / 4), h = Math.ceil(H / 4), f = gpu.floatOne;
  const light = gpu.target(w, h, f);
  gpu.draw(POINTS, light, { u_pic: pic, u_full: [W, H] });
  const tr = Math.max(1, Math.round((Math.min(W, H) * 0.015) / 4)), mean = boxBlur(gpu, light, tr, 1), deviation = gpu.target(w, h, f);
  gpu.draw(DEVIATION, deviation, { u_light: light, u_mean: mean });
  const spread = boxBlur(gpu, deviation, tr, 2), texture = gpu.target(w, h, "r8");
  gpu.draw(TEXTURE, texture, { u_spread: spread });
  gpu.release(light, mean, deviation, spread);
  return texture;
}

function render(gpu: Gpu, input: EffectInput): Surface {
  const { width: W, height: H } = input.full, { values } = input, m = Math.min(W, H), n = Math.round(num(values, "count"));
  const aimW = 96, aimH = Math.max(8, Math.round((aimW * H) / W)), aim = aimOf(readGrid(gpu, input.source, aimW, aimH), aimW, aimH);
  const c = [Math.max(0.08, Math.min(0.92, aim[0] + (num(values, "cx") - 0.5))) * W, Math.max(0.08, Math.min(0.92, aim[1] + (num(values, "cy") - 0.5))) * H];
  const r = mulberry32(input.seed * 53 + 11);
  const sc = Float32Array.from({ length: n }, () => r()), tu = Float32Array.from({ length: n }, () => r() - 0.5);
  const br = Float32Array.from({ length: n }, () => r() - 0.5), cut = Float32Array.from({ length: n }, () => (r() - 0.5) * 0.7), rot = r();
  const shards = new Float32Array(MAX_SHARDS * 4);
  for (let k = 0; k < n; k++) shards.set([sc[k], tu[k], br[k], cut[k]], k * 4);
  const focus = num(values, "focus"), zl = num(values, "smear") * 0.2;
  const pic = tonedPicture(gpu, input);
  let streak = pic;
  if (zl > 0.002) {
    streak = gpu.target(input.size.width, input.size.height);
    gpu.draw(STREAK, streak, { u_pic: pic, u_full: [W, H], u_c: c, u_zl: zl });
  }
  const texture = textureOf(gpu, input, pic);
  const out = gpu.target(input.size.width, input.size.height);
  gpu.draw(PRISM, out, {
    u_pic: pic,
    u_streak: streak,
    u_texture: texture,
    u_full: [W, H],
    u_c: c,
    u_n: n,
    u_shard: shards,
    u_rot: rot,
    u_focus: [0.06 + 0.75 * focus, 0.3 + 0.25 * focus, m * 0.5],
    u_e0: num(values, "disperse") * 0.05,
    u_bw: Math.max(1.5, m * 0.002),
    u_spread: num(values, "spread"),
    u_grid: [texture.width, texture.height],
  });
  gpu.release(pic, texture, streak === pic ? null : streak);
  return out;
}

const prism: Effect = { shaders: [...TONED_SHADERS, POINTS, DEVIATION, TEXTURE, STREAK, PRISM], render };

export default prism;
