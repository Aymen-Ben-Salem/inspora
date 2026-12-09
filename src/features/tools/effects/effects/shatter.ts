import { type Effect, type EffectInput, choice, num } from "../engine/effect";
import type { Gpu, Surface } from "../engine/gpu/gpu";
import { type Subject, subjectIn, subjectOf } from "../engine/helpers/subject";
import { TONED_SHADERS, tonedPicture } from "../engine/helpers/toned";
import { mulberry32 } from "../engine/random";

// Shatter: the picture behind a pane cracked by one blow. Cracks run out of the blow at uneven angles, each bending a
// little along its length, and ring round it at growing radii, uneven per shard; a pixel's shard is its (ray gap,
// ring). Each shard moves outward (Spread), turns a touch and catches its own light (Tilt); a crack is a bright line
// with a dark one beside it; the blow itself is powdered glass over the picture. Blow › Auto lands just off the
// picture's subject, close enough that the cracks cross it but never on it, a little toward the frame's thirds, and
// eases back to a fixed point on a busy picture; Blow › Point is Across and Down.
//
// Ported from his `drawShatter` at its final version (the Nov 29 fix, effects.js at dd71277), with one fix: his angle
// wrapped at a fixed ray 0.3 off the first crack, so the last shard split there into two shards with their own rings,
// shift and light, and no crack between them; here a pixel's angle wraps at the first crack itself.

const MAX_RAYS = 48;

const SHATTER = `
uniform sampler2D u_pic;
uniform vec2 u_full;
uniform vec2 u_p;
uniform int u_n;
uniform int u_m;
uniform int u_seed;
uniform vec4 u_ray[${MAX_RAYS}];
uniform float u_dm;
uniform float u_r0;
uniform float u_cw;
uniform float u_crack;
uniform float u_spread;
uniform float u_tilt;
uniform float u_fs;
const float TAU = 6.283185307179586;
vec3 pic(vec2 X) { return textureLod(u_pic, (X + 0.5) / u_full, 0.0).rgb * 255.0; }
// crack i's angle at radius rr (u_ray: its angle, and how far, how often and where it bends); ray n is ray 0 once round
float ang(int i, float rr) {
  vec4 r = u_ray[i < u_n ? i : i - u_n];
  return r.x + (i < u_n ? 0.0 : TAU) + r.y * sin(rr / u_dm * r.z + r.w);
}
// ring j's radius in ray gap i, uneven per shard; ring 0 is the blow, the one past the last never comes
float ring(int i, int j) {
  if (j <= 0) return 0.0;
  if (j > u_m) return 1e9;
  return u_r0 * pow(u_dm / u_r0, float(j) / (float(u_m) + 0.3)) * (1.0 + (ghash(i, j, u_seed) - 0.5) * 0.35);
}
// the light and the dark beside a crack at distance e from it: at the point, or averaged across a draft's wider pixel
float lightPart(float t) { float a = min(abs(t), u_cw); return sign(t) * (a - a * a / (2.0 * u_cw)); }
float darkPart(float t) { return sign(t) * (clamp(abs(t), u_cw, 2.2 * u_cw) - u_cw); }
vec2 crackAt(float e) {
  if (u_fs <= 0.0) return vec2(e < u_cw ? 0.75 * (1.0 - e / u_cw) : 0.0, e >= u_cw && e < 2.2 * u_cw ? 1.0 : 0.0);
  float a = e - 0.5 * u_fs, b = e + 0.5 * u_fs;
  return vec2(0.75 * (lightPart(b) - lightPart(a)), darkPart(b) - darkPart(a)) / u_fs;
}
void main() {
  vec2 X = gl_FragCoord.xy * u_full / u_size - 0.5, d = X - u_p;
  float rr = length(d);
  vec3 col = vec3(0.0);
  if (rr < u_r0 * 1.25) { // the blow: powdered glass over the picture, fading out at its rim
    vec2 b = floor(X / 2.0), j = vec2(ghash(int(b.x), int(b.y), 9), ghash(int(b.x), int(b.y), 8)) - 0.5;
    vec3 v0 = pic(X), v1 = min(vec3(255.0), pic(X + j * u_r0 * 0.3) * 1.1 + 40.0);
    col = v0 + (v1 - v0) * 0.6 * (1.0 - smooth01(u_r0 * 0.7, u_r0 * 1.25, rr));
    if (rr < u_r0 * 0.7) { o_col = vec4(clamp(col, 0.0, 255.0) / 255.0, 1.0); return; }
  }
  float ph = d.x == 0.0 && d.y == 0.0 ? 0.0 : atan(d.y, d.x);
  if (ph < ang(0, rr)) ph += TAU;
  int i = 0;
  for (int k = 1; k < ${MAX_RAYS}; k++) { // the ray gap: past every crack the angle is beyond (one bends at most 0.06)
    if (k >= u_n) break;
    vec4 r = u_ray[k];
    if (r.x + 0.0601 < ph || ph > r.x + r.y * sin(rr / u_dm * r.z + r.w)) i = k;
    else break;
  }
  int j = 0;
  for (int k = 0; k <= 10; k++) {
    if (j > u_m || rr <= ring(i, j + 1)) break;
    j++;
  }
  // the shard: its middle, how far it moves out, its turn and its light
  float a = (ang(i, 1.0) + ang(i + 1, 1.0)) * 0.5, inner = ring(i, j), outer = ring(i, j + 1);
  float rm = (inner + min(outer, u_dm * 1.2)) * 0.5, push = u_spread * (rm * 0.035 + ghash(i, j, 3) * u_full.y * 0.02);
  float t = (ghash(i, j, 4) - 0.5) * u_tilt * 0.06, br = 1.0 + (ghash(i, j, 5) - 0.5) * u_tilt * 0.3;
  vec2 dir = vec2(cos(a), sin(a)), c = u_p + dir * rm, q = X - c;
  vec2 S = c + vec2(q.x * cos(t) + q.y * sin(t), -q.x * sin(t) + q.y * cos(t)) - dir * push;
  float e = min(min(abs(ph - ang(i, rr)) * rr, abs(ang(i + 1, rr) - ph) * rr), min(abs(rr - inner), abs(outer - rr)));
  vec2 cr = crackAt(e);
  vec3 v = pic(S) * br * (1.0 - 0.28 * u_crack * cr.y);
  v += (255.0 - v) * u_crack * cr.x;
  if (rr < u_r0 * 1.25) v = col + (v - col) * smooth01(u_r0 * 0.7, u_r0 * 1.25, rr);
  o_col = vec4(clamp(v, 0.0, 255.0) / 255.0, 1.0);
}`;

const aims = new WeakMap<Subject, Map<number, [number, number]>>();

/** Where Blow › Auto lands, in fractions of the frame: just off the subject, toward the thirds; a fixed point on a busy picture. */
function autoBlow(subject: Subject, aspect: number): [number, number] {
  let byAspect = aims.get(subject);
  if (!byAspect) aims.set(subject, (byAspect = new Map()));
  const hit = byAspect.get(aspect);
  if (hit) return hit;
  const S = subject, a = aspect, reach = 0.5 * Math.max((S.x1 - S.x0) * a, S.y1 - S.y0), third = (v: number) => Math.min(Math.abs(v - 1 / 3), Math.abs(v - 2 / 3));
  let best = 1e9, bx = 0.42, by = 0.46;
  for (let j = 0; j <= 10; j++) {
    for (let i = 0; i <= 16; i++) {
      const px = 0.1 + (0.8 * i) / 16, py = 0.12 + (0.76 * j) / 10, dc = Math.hypot((px - S.cx) * a, py - S.cy);
      const e = subjectIn(S, px, py, 0.14, a) * 12 + subjectIn(S, px, py, 0.24, a) * 2.5 + Math.abs(dc - (reach + 0.16)) * 1.2 + Math.max(0, 0.2 - Math.min(px, 1 - px) * a, 0.2 - Math.min(py, 1 - py)) * 4 + third(px) * 0.4 + third(py) * 0.4;
      if (e < best) {
        best = e;
        bx = px;
        by = py;
      }
    }
  }
  const blow: [number, number] = [0.42 + (bx - 0.42) * S.conf, 0.46 + (by - 0.46) * S.conf];
  byAspect.set(aspect, blow);
  return blow;
}

function render(gpu: Gpu, input: EffectInput): Surface {
  const { width: W, height: H } = input.full, { values } = input;
  const [fx, fy] = choice(values, "aim") === "point" ? [num(values, "cx"), num(values, "cy")] : autoBlow(subjectOf(gpu, input.source, input.full), W / H);
  const n = Math.round(num(values, "shards")), m = Math.round(num(values, "rings")), px = fx * W, py = fy * H, r = mulberry32(input.seed * 53 + 11);
  const rays = new Float32Array(MAX_RAYS * 4);
  for (let i = 0; i < n; i++) {
    const angle = ((i + 0.5 + (r() - 0.5) * 0.7) / n) * Math.PI * 2;
    rays.set([angle, (r() - 0.5) * 0.12, 3 + r() * 6, r() * 6.28], i * 4);
  }
  const crack = num(values, "crack"), pic = tonedPicture(gpu, input), out = gpu.target(input.size.width, input.size.height);
  gpu.draw(SHATTER, out, {
    u_pic: pic,
    u_full: [W, H],
    u_p: [px, py],
    u_n: n,
    u_m: m,
    u_seed: input.seed,
    u_ray: rays,
    u_dm: Math.hypot(Math.max(px, W - px), Math.max(py, H - py)),
    u_r0: H * 0.02,
    u_cw: Math.max(0.6, crack * H * 0.0024),
    u_crack: crack,
    u_spread: num(values, "spread"),
    u_tilt: num(values, "tilt"),
    u_fs: input.size.width === W ? 0 : W / input.size.width,
  });
  gpu.release(pic);
  return out;
}

const shatter: Effect = { shaders: [...TONED_SHADERS, SHATTER], render };

export default shatter;
