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
// the same streaks), then given their Strength and screened back over the picture on the GPU.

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
 * The streams before Strength: each pixel's light carried along its row (three channels of four, as 16-bit floats, the
 * form the GPU takes them in), already times its row's own factors (1 - decay, √length, its gust). Strength only scales
 * them, so a drag of it draws from these as they are.
 */
type Streams = { w: number; h: number; acc: Uint16Array };

const F32 = new Float32Array(1), BITS = new Uint32Array(F32.buffer);
/**
 * A light of 0 or more as a 16-bit float, rounded: 11 bits of it, a twentieth of a level of the picture at most. Under
 * the smallest whole 16-bit float (6.2e-5, rounded up; far below what Strength at its most can show) it is 0.
 */
export function half(v: number): number {
  if (v < 6.2e-5) return 0;
  F32[0] = v;
  const h = ((BITS[0] + 0x1000) >> 13) - 0x1c000; // the 32-bit float's exponent and top ten bits, its exponent moved from 127 to 15
  return h > 0x7bff ? 0x7bff : h;
}

const SHINE = `
uniform sampler2D u_streams;
uniform float u_gain;
void main() { // a stream's light as it shows: 1 − e^−x, so no pile of light burns past white
  o_col = vec4(1.0 - exp(-u_gain * texelFetch(u_streams, ivec2(gl_FragCoord.xy), 0).rgb), 1.0);
}`;

/**
 * Where a stream stops: a darker shape with an edge, so the subject stands in front of the moving light instead of
 * turning into a ghost under it. Flat darks (a night sky, a studio backdrop) let it run. Kept per lights at the last
 * darkness `lo`, so only the tone, Direction and Threshold find them again.
 */
const walls = new WeakMap<Lights, { lo: number; Ob: Float32Array }>();
function wallsOf(lit: Lights, lo: number): Float32Array {
  const found = walls.get(lit);
  if (found?.lo === lo) return found.Ob;
  const { w, h, L } = lit, O = new Float32Array(w * h), e2 = Math.max(2, Math.round(h * 0.004));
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
  const Ob = blur(O, w, h, Math.max(1, Math.round(h * 0.004)));
  walls.set(lit, { lo, Ob });
  return Ob;
}

function streamsOf(lit: Lights, s: Wind): Streams {
  const { w, h, d, L, LB, Sc, hs, tot } = lit, n = w * h;
  let qv = 255, top = 255;
  for (let cc = 0, want = tot * (0.01 + 0.17 * (1 - s.thresh)); qv > 0 && (cc += hs[qv]) < want; ) qv--;
  for (let cc = 0; top > 0 && (cc += hs[top]) < tot * 0.003; ) top--; // the light of the brightest spots, so a pale photo streaks as well as a night one
  const t0 = Math.min(0.92, Math.max(0.3 + 0.5 * s.thresh, qv / 255)), span = Math.max(0.06, top / 255 - t0), r = mulberry32(s.seed * 41 + 9), rows = rowNoise(h + 1, r);
  const base = (0.03 + 0.5 * s.length) * s.long * s.q, st = s.streaks;
  const Ob = wallsOf(lit, t0 * 0.75), n0 = h * 0.04, n1 = h * 0.12, acc = new Uint16Array(n * 4), faded = Math.ceil(n1) + 1;
  const fade = new Float64Array(faded + 1); // smooth(n0, n1, far) by the whole number far; 1 from faded on
  for (let f = 0; f <= faded; f++) fade[f] = smooth(n0, n1, f);
  for (let y = 0; y < h; y++) {
    const rv = (1 - st) * 0.6 + st * (0.55 * rows[y] + 0.45 * ghash(y, s.seed, 3) ** 1.5) * 1.3, len = Math.max(2, base * (0.15 + 1.25 * rv)), dec = Math.exp(-1 / len);
    const own = (1 - dec) * Math.sqrt(len) * 0.45 * (1 - st * 0.4 + st * 0.8 * ghash(y, s.seed, 7));
    let ar = 0, ag = 0, ab = 0, far = 1e9;
    for (let x = 0, k = y * w; x < w; x++, k++) {
      let er = 0, eg = 0, eb = 0;
      if (Sc[k] > t0) { // a light: what it sends, its colour pushed from its grey
        const b = Math.min(1, (Sc[k] - t0) / span) ** 1.4 * (0.65 + 0.35 * smooth(-0.03, 0.1, L[k] - LB[k])), o = k * 4, mm = (d[o] + d[o + 1] + d[o + 2]) / 3;
        er = Math.fround((Math.max(0, Math.min(255, mm + (d[o] - mm) * 1.5)) / 255) * b);
        eg = Math.fround((Math.max(0, Math.min(255, mm + (d[o + 1] - mm) * 1.5)) / 255) * b);
        eb = Math.fround((Math.max(0, Math.min(255, mm + (d[o + 2] - mm) * 1.5)) / 255) * b);
      } else if (ar === 0 && ag === 0 && ab === 0) continue; // no light yet in this row: nothing streams
      far = er + eg + eb > 0.15 ? 0 : far + 1; // a stream leaving its own light is not stopped by that light's far rim
      const dk = dec * (1 - Math.min(0.5, Ob[k] * 1.3) * fade[far < faded ? far : faded]);
      ar = ar * dk + er;
      ag = ag * dk + eg;
      ab = ab * dk + eb;
      acc[k * 4] = half(ar * own);
      acc[k * 4 + 1] = half(ag * own);
      acc[k * 4 + 2] = half(ab * own);
    }
  }
  return { w, h, acc };
}

// the streams of the last settings but Strength, per picture's lights
const streams = new WeakMap<Lights, { key: string; streams: Streams }>();
function keptStreams(lit: Lights, s: Wind): Streams {
  const key = `${s.length}|${s.thresh}|${s.streaks}|${s.seed}|${s.long}|${s.q}`, found = streams.get(lit);
  if (found?.key === key) return found.streams;
  const made = streamsOf(lit, s);
  streams.set(lit, { key, streams: made });
  return made;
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
  shaders: [TURN, SHINE, WIND, ...TONED_SHADERS],
  render(gpu, input) {
    const { width: W, height: H } = input.full, { values } = input, q = Math.min(1, 1000 / H), A = (num(values, "angle") * Math.PI) / 180;
    const lit = keptLights(gpu, input, q, A), dim = num(values, "dim"), amount = num(values, "amount");
    const flow = keptStreams(lit, { length: num(values, "length"), thresh: num(values, "thresh"), streaks: num(values, "streaks"), seed: input.seed, long: Math.max(W, H), q });
    // the streams are sent once and Strength maps them on the GPU: a drag of it or of Darken costs no CPU work
    const streaks = gpu.kept(flow, `${amount}`, () => {
      const sent = gpu.uploadKept(flow.w, flow.h, "rgba16f", flow.acc), shown = gpu.target(flow.w, flow.h);
      gpu.draw(SHINE, shown, { u_streams: sent, u_gain: amount * 2.6 });
      gpu.release(sent);
      return shown;
    });
    const pic = tonedPicture(gpu, input, W, H), out = gpu.target(input.size.width, input.size.height);
    // a pale photo darkens a touch more, or white streaks on white fog never show
    gpu.draw(WIND, out, { u_pic: pic, u_streaks: streaks, u_full: [W, H], u_turn: [Math.cos(A), Math.sin(A)], u_q: q, u_dim: dim * 0.5 + 0.12 * lit.pale * Math.min(1, dim * 4) });
    gpu.release(pic, streaks);
    return out;
  },
};

export default wind;
