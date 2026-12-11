import { type Effect, type EffectInput, num } from "../engine/effect";
import type { Gpu } from "../engine/gpu/gpu";
import { bilinearAt, blur, clamp01, smooth, steadyTone, taps } from "../engine/grid";
import { averagedMain } from "../engine/helpers/averaged";
import { TONED_SHADERS, tonedPicture } from "../engine/helpers/toned";
import { ghash, mulberry32 } from "../engine/random";

// Long exposure: the photo stays sharp and only its brightest parts move, streaming away in fine streaks of their own
// colour. The lights that stream are the top few per cent, judged against their surroundings, so on a pale photo the
// lights that stand out stream and not the whole fog; a stream stops where it meets a darker shape with an edge, so the
// subject stands in front of the moving light. Each row of the turned picture runs its own streak length. Ported from
// his `drawWindFix_wind` (effects.js at dd71277, his Nov 29 fix). The streaks are a running sum along each row of the
// picture turned to the wind, worked out on the CPU at up to 1000 rows (laid out on the full render, so a draft shows
// the same streaks) and screened back over the picture on the GPU.

const TURN = `
uniform sampler2D u_pic; // the toned picture at the streaks' scale
uniform vec2 u_turn; // cos, sin of the wind's angle
void main() {
  vec2 size = vec2(textureSize(u_pic, 0)), d = floor(gl_FragCoord.xy) + 0.5 - u_size * 0.5;
  vec2 p = size * 0.5 + vec2(d.x * u_turn.x - d.y * u_turn.y, d.x * u_turn.y + d.y * u_turn.x);
  bool inside = p.x >= 0.0 && p.y >= 0.0 && p.x < size.x && p.y < size.y;
  o_col = inside ? vec4(texture(u_pic, p / size).rgb, 1.0) : vec4(0.0);
}`;

const WIND = `
uniform sampler2D u_pic;
uniform sampler2D u_streaks;
uniform vec2 u_full;
uniform vec2 u_turn;
uniform float u_q;
uniform float u_dim;
vec3 wind(vec2 at) {
  vec2 p = at + 0.5, size = vec2(textureSize(u_streaks, 0)), d = (p - u_full * 0.5) * u_q;
  vec2 u = size * 0.5 + vec2(d.x * u_turn.x + d.y * u_turn.y, -d.x * u_turn.y + d.y * u_turn.x); // the wind's frame
  vec3 c = texelFetch(u_pic, ivec2(at), 0).rgb * (1.0 - u_dim);
  vec3 s = u.x >= 0.0 && u.y >= 0.0 && u.x <= size.x && u.y <= size.y ? texture(u_streaks, u / size).rgb : vec3(0.0);
  return 1.0 - (1.0 - c) * (1.0 - s);
}
${averagedMain("wind")}`;

/** His edgeNoise: 1D noise of a few octaves, n values in 0..1, from the stream r. */
function rowNoise(n: number, r: () => number): Float32Array {
  const out = new Float32Array(n);
  for (const [f, amp] of [[6, 0.5], [23, 0.3], [97, 0.2]]) {
    const pts = Array.from({ length: f + 2 }, r);
    for (let i = 0; i < n; i++) {
      const t = (i / n) * f, i0 = t | 0, u = t - i0, w = u * u * (3 - 2 * u);
      out[i] += amp * (pts[i0] + (pts[i0 + 1] - pts[i0]) * w);
    }
  }
  return out;
}

/** The light's surroundings: averaged in blocks of 4, blurred wide, read back up. Cells outside the picture (< 0) don't count. */
function surroundings(L: Float32Array, w: number, h: number): Float32Array {
  const q = 4, sw = Math.ceil(w / q), sh = Math.ceil(h / q), S = new Float32Array(sw * sh), C = new Float32Array(sw * sh);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const v = L[y * w + x];
      if (v < 0) continue;
      const i = ((y / q) | 0) * sw + ((x / q) | 0);
      S[i] += v;
      C[i]++;
    }
  for (let i = 0; i < S.length; i++) S[i] = C[i] ? S[i] / C[i] : 0;
  const r = Math.max(2, Math.round(Math.min(sw, sh) * 0.06)), B = blur(blur(S, sw, sh, r), sw, sh, r), o = new Float32Array(w * h);

  const X = taps(sw, w, (x) => x / q), Y = taps(sh, h, (y) => y / q);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) o[y * w + x] = bilinearAt(B, sw, X, x, Y, y);
  return o;
}

/** What the streaks start from, for one picture, tone and angle: the turned picture and its lights. */
type Lights = { w: number; h: number; d: Uint8Array; L: Float32Array; LB: Float32Array; Sc: Float32Array; hs: Uint32Array; tot: number; pale: number };

export function lightsOf(d: Uint8Array, w: number, h: number): Lights {
  const n = w * h, L = new Float32Array(n), hist = new Uint32Array(256);
  let tot = 0;
  for (let k = 0; k < n; k++) {
    if (d[k * 4 + 3] < 128) {
      L[k] = -1;
      continue;
    }
    const l = (0.2126 * d[k * 4] + 0.7152 * d[k * 4 + 1] + 0.0722 * d[k * 4 + 2]) / 255;
    L[k] = l;
    hist[Math.min(255, (l * 255) | 0)]++;
    tot++;
  }
  let med = 0;
  for (let cc = 0; med < 255 && (cc += hist[med]) < tot * 0.5; ) med++;
  const pale = smooth(0.5, 0.8, med / 255), LB = surroundings(L, w, h), Sc = new Float32Array(n), hs = new Uint32Array(256);
  // the light against its surroundings: on a pale photo the lights that stand out stream, not the whole fog
  for (let k = 0; k < n; k++) {
    if (L[k] < 0) {
      Sc[k] = -1;
      continue;
    }
    const v = clamp01(L[k] + pale * 0.9 * (L[k] - LB[k]));
    Sc[k] = v;
    hs[Math.min(255, (v * 255) | 0)]++;
  }
  return { w, h, d, L, LB, Sc, hs, tot, pale };
}

type Wind = { length: number; thresh: number; streaks: number; seed: number; long: number; q: number };

/**
 * The streams before Strength: each pixel's light carried along its row (three channels) and each row's own factors
 * (1 - decay, √length, its gust). Strength only scales them, so a drag of it reuses these.
 */
type Streams = { n: number; w: number; acc: Float32Array; rowC: Float64Array; rowL: Float64Array; rowF: Float64Array };

/**
 * A stream's light as a byte: 255 (1 − e^−x), rounded. Under 0.0019 it rounds to 0 and past 6.25 to 255 (at 0.484
 * and 254.508, inside the halves either side), so most of a frame skips the exponential.
 */
const streamByte = (a: number, g: number) => {
  const x = a * g;
  return x < 0.0019 ? 0 : x > 6.25 ? 255 : Math.round(255 * (1 - Math.exp(-x)));
};

/** The streaks in the wind's frame at Strength `amount`: RGBA bytes, w × h. */
function shone({ n, w, acc, rowC, rowL, rowF }: Streams, amount: number): Uint8Array {
  const gain = amount * 2.6, out = new Uint8Array(n * 4);
  for (let y = 0, h = rowC.length; y < h; y++) {
    const g = gain * rowC[y] * rowL[y] * 0.45 * rowF[y];
    for (let x = 0, k = y * w; x < w; x++, k++) {
      const o = k * 4;
      out[o] = streamByte(acc[k * 3], g);
      out[o + 1] = streamByte(acc[k * 3 + 1], g);
      out[o + 2] = streamByte(acc[k * 3 + 2], g);
      out[o + 3] = 255;
    }
  }
  return out;
}

function streamsOf(lit: Lights, s: Wind): Streams {
  const { w, h, d, L, LB, Sc, hs, tot } = lit, n = w * h;
  let qv = 255, top = 255;
  for (let cc = 0, want = tot * (0.01 + 0.17 * (1 - s.thresh)); qv > 0 && (cc += hs[qv]) < want; ) qv--;
  for (let cc = 0; top > 0 && (cc += hs[top]) < tot * 0.003; ) top--; // the light of the brightest spots, so a pale photo streaks as well as a night one
  const t0 = Math.min(0.92, Math.max(0.3 + 0.5 * s.thresh, qv / 255)), span = Math.max(0.06, top / 255 - t0), r = mulberry32(s.seed * 41 + 9), rows = rowNoise(h + 1, r);
  const base = (0.03 + 0.5 * s.length) * s.long * s.q, st = s.streaks, E = new Float32Array(n * 3);
  for (let k = 0; k < n; k++) {
    if (Sc[k] <= t0) continue;
    const b = Math.min(1, (Sc[k] - t0) / span) ** 1.4 * (0.65 + 0.35 * smooth(-0.03, 0.1, L[k] - LB[k])), o = k * 4, mm = (d[o] + d[o + 1] + d[o + 2]) / 3;
    for (let ch = 0; ch < 3; ch++) E[k * 3 + ch] = (Math.max(0, Math.min(255, mm + (d[o + ch] - mm) * 1.5)) / 255) * b;
  }
  // A stream stops where it meets a darker shape with an edge: the subject stands in front of the moving light instead
  // of turning into a ghost under it. Flat darks (a night sky, a studio backdrop) let it run.
  const O = new Float32Array(n), lo = t0 * 0.75, e2 = Math.max(2, Math.round(h * 0.004));
  for (let y = e2; y < h - e2; y++) {
    for (let x = e2, k = y * w + e2; x < w - e2; x++, k++) {
      const l = L[k];
      if (l < 0 || l > lo) continue;
      const g = Math.abs(L[k + 1] - L[k - 1]) + Math.abs(L[k + w] - L[k - w]);
      if (g < 0.05) continue;
      if (Math.max(L[k - e2], L[k + e2], L[k - e2 * w], L[k + e2 * w]) > lo) continue; // the rim of a light is where streams leave from, not a wall
      O[k] = smooth(0.05, 0.16, g) * (1 - smooth(lo * 0.7, lo, l));
    }
  }
  const Ob = blur(O, w, h, Math.max(1, Math.round(h * 0.004))), n0 = h * 0.04, n1 = h * 0.12, acc = new Float32Array(n * 3), faded = Math.ceil(n1) + 1;
  const fade = new Float64Array(faded + 1); // smooth(n0, n1, far) by the whole number far; 1 from faded on
  for (let f = 0; f <= faded; f++) fade[f] = smooth(n0, n1, f);
  const rowC = new Float64Array(h), rowL = new Float64Array(h), rowF = new Float64Array(h);
  for (let y = 0; y < h; y++) {
    const rv = (1 - st) * 0.6 + st * (0.55 * rows[y] + 0.45 * ghash(y, s.seed, 3) ** 1.5) * 1.3, len = Math.max(2, base * (0.15 + 1.25 * rv)), dec = Math.exp(-1 / len);
    [rowC[y], rowL[y], rowF[y]] = [1 - dec, Math.sqrt(len), 1 - st * 0.4 + st * 0.8 * ghash(y, s.seed, 7)];
    let ar = 0, ag = 0, ab = 0, far = 1e9;
    for (let x = 0, k = y * w; x < w; x++, k++) {
      far = E[k * 3] + E[k * 3 + 1] + E[k * 3 + 2] > 0.15 ? 0 : far + 1; // a stream leaving its own light is not stopped by that light's far rim
      const dk = dec * (1 - Math.min(0.5, Ob[k] * 1.3) * fade[far < faded ? far : faded]);
      ar = ar * dk + E[k * 3];
      ag = ag * dk + E[k * 3 + 1];
      ab = ab * dk + E[k * 3 + 2];
      acc[k * 3] = ar;
      acc[k * 3 + 1] = ag;
      acc[k * 3 + 2] = ab;
    }
  }
  return { n, w, acc, rowC, rowL, rowF };
}

// the streaks at the last Strength, per streams: a drag of Darken sends the same ones (gpu.uploadKept)
const shines = new WeakMap<Streams, { amount: number; bytes: Uint8Array }>();
function keptShine(s: Streams, amount: number): Uint8Array {
  const found = shines.get(s);
  if (found?.amount === amount) return found.bytes;
  const bytes = shone(s, amount);
  shines.set(s, { amount, bytes });
  return bytes;
}

// the streams of the last few settings but Strength, per picture's lights
const streams = new WeakMap<Lights, Map<string, Streams>>();
function keptStreams(lit: Lights, s: Wind): Streams {
  let m = streams.get(lit);
  if (!m) streams.set(lit, (m = new Map()));
  const key = `${s.length}|${s.thresh}|${s.streaks}|${s.seed}|${s.long}|${s.q}`;
  let found = m.get(key);
  if (found) m.delete(key);
  else found = streamsOf(lit, s);
  m.set(key, found);
  if (m.size > 1) m.delete(m.keys().next().value!);
  return found;
}

const kept = new Map<string, Lights>(); // a drag of anything but the tone and Direction streams from the same lights
function keptLights(gpu: Gpu, input: EffectInput, q: number, A: number): Lights {
  const { width: W, height: H } = input.full, tone = steadyTone(input.tone), { contrast, light, invert } = tone;
  const key = `${input.source.key}|${W}x${H}|${contrast}|${light}|${invert}|${A}`;
  let found = kept.get(key);
  if (found) kept.delete(key);
  else {
    const ca = Math.cos(A), sa = Math.sin(A);
    const w = Math.ceil((Math.abs(W * ca) + Math.abs(H * sa)) * q) + 2, h = Math.ceil((Math.abs(W * sa) + Math.abs(H * ca)) * q) + 2;
    const pic = tonedPicture(gpu, { ...input, tone }, Math.max(1, Math.round(W * q)), Math.max(1, Math.round(H * q))), turned = gpu.target(w, h);
    gpu.draw(TURN, turned, { u_pic: pic, u_turn: [ca, sa] });
    found = lightsOf(gpu.read(turned) as Uint8Array, w, h);
    gpu.release(pic, turned);
  }
  kept.set(key, found);
  if (kept.size > 2) kept.delete(kept.keys().next().value!);
  return found;
}

const wind: Effect = {
  shaders: [TURN, WIND, ...TONED_SHADERS],
  render(gpu, input) {
    const { width: W, height: H } = input.full, { values } = input, q = Math.min(1, 1000 / H), A = (num(values, "angle") * Math.PI) / 180;
    const lit = keptLights(gpu, input, q, A), dim = num(values, "dim");
    const streaks = gpu.uploadKept(lit.w, lit.h, "rgba8", keptShine(keptStreams(lit, { length: num(values, "length"), thresh: num(values, "thresh"), streaks: num(values, "streaks"), seed: input.seed, long: Math.max(W, H), q }), num(values, "amount")));
    const pic = tonedPicture(gpu, input, W, H), out = gpu.target(input.size.width, input.size.height);
    // a pale photo darkens a touch more, or white streaks on white fog never show
    gpu.draw(WIND, out, { u_pic: pic, u_streaks: streaks, u_full: [W, H], u_turn: [Math.cos(A), Math.sin(A)], u_q: q, u_dim: dim * 0.5 + 0.12 * lit.pale * Math.min(1, dim * 4) });
    gpu.release(pic, streaks);
    return out;
  },
};

export default wind;
