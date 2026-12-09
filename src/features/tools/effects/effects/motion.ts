import { choice, type Effect, type EffectInput, num } from "../engine/effect";
import type { Gpu, Surface } from "../engine/gpu/gpu";
import { TONED_SHADERS, tonedPicture } from "../engine/helpers/toned";

// Motion: speed in a still. Line streaks the picture along a direction, Zoom bursts it out from a point, Spin turns
// it round the point; Colour split moves red, green and blue different distances, and Keep sharp lays the picture
// back over a disc round the point. Each is the mean of T evenly spaced copies (T a power of two, copies at most 0.4%
// of the height apart), the copies a similarity of the last (a move, a scale, or a turn with a steady growth), so
// the mean is two passes: the mean of up to 16 copies, then the mean of up to 16 of those.
// Ported from his `drawMotion` at its final version (the Nov 29 fix, effects.js at dd71277), which took the mean by
// doubling on canvases. Fixed: his Line canvas was padded by half the streak on each side while the copies all came
// from one side, so near that edge some copies fell off the canvas and the streak there was short; here every copy
// is read from the enlarged picture, as his comment meant.

const MOTION = `
uniform sampler2D u_src;
uniform int u_first;
uniform vec2 u_full;
uniform vec4 u_from;
uniform vec4 u_to;
uniform vec2 u_q;
uniform float u_s;
uniform vec2 u_tb;
uniform float u_back;
uniform vec2 u_p;
uniform vec4 u_m;
uniform vec2 u_t;
uniform int u_taps;
uniform sampler2D u_acc;
uniform int u_hasAcc;
uniform vec3 u_add;
uniform sampler2D u_pic;
uniform vec3 u_keep;
// The first pass reads the toned picture through the base transform (scaled by 1 / u_s round u_q and moved by u_tb;
// with u_back, scaled u_back times more where that leaves the frame); the second reads the first pass's means, which
// cover u_from (in full-render pixels).
vec3 read(vec2 Z) {
  if (u_first == 0) return textureLod(u_src, (Z - u_from.xy) / u_from.zw, 0.0).rgb;
  vec2 q = u_q + (Z - u_q) / u_s + u_tb;
  if (u_back > 0.0 && (q.x < 0.0 || q.y < 0.0 || q.x > u_full.x || q.y > u_full.y)) q = u_q + (Z - u_q) / (u_s * u_back) + u_tb;
  return textureLod(u_src, q / u_full, 0.0).rgb;
}
void main() {
  vec2 Y = u_to.xy + gl_FragCoord.xy * u_to.zw / u_size, Z = Y;
  mat2 M = mat2(u_m.xy, u_m.zw);
  vec3 sum = vec3(0.0);
  for (int j = 0; j < u_taps; j++) { // each copy the last one moved by a step: Z -> p + M (Z - p) + t
    sum += read(Z);
    Z = u_p + M * (Z - u_p) + u_t;
  }
  vec3 c = sum / float(u_taps) * u_add; // the channels this pass adds, at their share
  if (u_hasAcc == 1) c += texelFetch(u_acc, ivec2(gl_FragCoord.xy), 0).rgb;
  if (u_keep.z > 0.0) c = mix(c, textureLod(u_pic, Y / u_full, 0.0).rgb, clamp((u_keep.z - length(Y - u_keep.xy)) / (0.65 * u_keep.z), 0.0, 1.0));
  o_col = vec4(c, 1.0);
}`;

/** A similarity about p: Y -> p + M (Y - p) + t, M as its two columns. */
type Step = { readonly m: readonly [number, number, number, number]; readonly t: readonly [number, number] };
/** Where a picture is read in the first pass: scaled by 1 / s round q, moved by tb; back > 0 backs the frame's edge. */
type Base = { readonly q: readonly [number, number]; readonly s: number; readonly tb: readonly [number, number]; readonly back: number };
/** One run of copies: its base, the step from each copy to the next, how many, and the channels it gives at what share. */
type Run = { readonly base: Base; readonly step: Step; readonly taps: number; readonly add: readonly [number, number, number] };

/** The step taken n times: M^n, and t carried through. */
function power(step: Step, n: number): Step {
  let m: [number, number, number, number] = [1, 0, 0, 1], t: [number, number] = [0, 0];
  for (let i = 0; i < n; i++) {
    // (M, t) after (m, t'): Y -> p + M (p + m (Y - p) + t' - p) + t
    const [a, b, c, d] = step.m;
    m = [a * m[0] + c * m[1], b * m[0] + d * m[1], a * m[2] + c * m[3], b * m[2] + d * m[3]];
    t = [a * t[0] + c * t[1] + step.t[0], b * t[0] + d * t[1] + step.t[1]];
  }
  return { m, t };
}

const apply = (s: Step, p: readonly [number, number], x: number, y: number): [number, number] => {
  const dx = x - p[0], dy = y - p[1];
  return [p[0] + s.m[0] * dx + s.m[2] * dy + s.t[0], p[1] + s.m[1] * dx + s.m[3] * dy + s.t[1]];
};

/** The copies' count: a power of two, at least n, with copies at most 0.4% of the height apart over the move. */
function tapsFor(move: number, n: number, H: number): number {
  if (!(move > 0)) return 1; // every copy the same
  let T = 2;
  while (T < 256 && (T < n || move / (T - 1) > H * 0.004)) T *= 2;
  return T;
}

/** The runs a pass of strength k makes (Spin: two, one each way, averaged), giving the channels in `add`. */
function runsFor(input: EffectInput, k: number, add: readonly [number, number, number]): Run[] {
  const { width: W, height: H } = input.full, { values } = input, amount = num(values, "amount");
  const p: [number, number] = [num(values, "cx") * W, num(values, "cy") * H];
  const n = Math.max(6, Math.min(64, Math.round(10 + amount * 50)));
  const dx0 = Math.max(p[0], W - p[0]), dy0 = Math.max(p[1], H - p[1]), Rmax = Math.hypot(dx0, dy0);
  const mode = choice(values, "mode");
  if (mode === "zoom") {
    const top = 1 + k * amount * 0.5, T = tapsFor((top - 1) * Rmax, n, H), f = top ** (1 / Math.max(1, T - 1));
    return [{ base: { q: p, s: 1, tb: [0, 0], back: 0 }, step: { m: [1 / f, 0, 0, 1 / f], t: [0, 0] }, taps: T, add }];
  }
  if (mode === "spin") {
    // each half of the turn is a spiral (a turn with a steady growth, so no copy shows a corner), which composes like a plain turn
    const rx = (k * amount * 0.6) / 2;
    const scOf = (r: number) => {
      const c2 = Math.abs(Math.cos(r)), s2 = Math.abs(Math.sin(r));
      return Math.max(1, ((dx0 * c2 + dy0 * s2) / dx0) * 1.02, ((dx0 * s2 + dy0 * c2) / dy0) * 1.02);
    };
    const sc0 = scOf(0), gam = rx > 1e-4 ? Math.log(scOf(rx) / sc0) / rx : 0;
    const T = tapsFor(rx * Rmax * 0.6, n, H), d = rx / Math.max(1, T - 1), e = Math.exp(-gam * d);
    const half = add.map((a) => a / 2) as [number, number, number];
    return [1, -1].map((h) => {
      const c = Math.cos(-h * d) * e, s = Math.sin(-h * d) * e;
      return { base: { q: p, s: sc0, tb: [0, 0], back: 2.2 }, step: { m: [c, s, -s, c], t: [0, 0] }, taps: T, add: half };
    });
  }
  // a line: the picture enlarged enough that every copy covers the frame, streaked symmetrically round where it was
  const A = (num(values, "angle") * Math.PI) / 180, ca = Math.cos(A), sa = Math.sin(A);
  const L = amount * 0.22 * Math.max(W, H) * k, sc = 1 + (Math.abs(L) / Math.min(W, H)) * 1.1;
  const T = tapsFor(Math.abs(L), n, H), d = L / Math.max(1, T - 1);
  return [{ base: { q: [W / 2, H / 2], s: sc, tb: [(L / 2) * ca / sc, (L / 2) * sa / sc], back: 0 }, step: { m: [1, 0, 0, 1], t: [-d * ca, -d * sa] }, taps: T, add }];
}

const FIRST = 16; // copies the first pass takes the mean of

function render(gpu: Gpu, input: EffectInput): Surface {
  const { width: W, height: H } = input.full, { width: w, height: h } = input.size, { values } = input;
  const kx = w / W, ky = h / H;
  const split = num(values, "split"), keep = num(values, "keep");
  const p: [number, number] = [num(values, "cx") * W, num(values, "cy") * H];
  const runs =
    split > 0.01
      ? [
          ...runsFor(input, 1 - split * 0.6, [1, 0, 0]),
          ...runsFor(input, 1, [0, 1, 0]),
          ...runsFor(input, 1 + split * 0.6, [0, 0, 1]),
        ]
      : runsFor(input, 1, [1, 1, 1]);
  const pic = tonedPicture(gpu, input);
  let acc: Surface | null = null;
  runs.forEach((run, i) => {
    const last = i === runs.length - 1;
    const common = {
      u_full: [W, H],
      u_p: p,
      u_hasAcc: acc ? 1 : 0,
      u_acc: acc ?? pic,
      u_add: run.add,
      u_pic: pic,
      u_keep: last && keep > 0 ? [p[0], p[1], Math.max(W, H) * (0.08 + 0.45 * keep)] : [0, 0, 0],
    };
    const base = { u_q: run.base.q, u_s: run.base.s, u_tb: run.base.tb, u_back: run.base.back };
    const out = gpu.target(w, h);
    if (run.taps <= FIRST) {
      gpu.draw(MOTION, out, { ...common, ...base, u_src: pic, u_first: 1, u_to: [0, 0, W, H], u_from: [0, 0, W, H], u_m: run.step.m, u_t: run.step.t, u_taps: run.taps });
    } else {
      // the first pass's means, over everything the second pass reads: the frame's corners carried by each of its steps
      const second = power(run.step, FIRST), rest = run.taps / FIRST;
      let x0 = 0, y0 = 0, x1 = W, y1 = H;
      for (let r = 1; r < rest; r++) {
        const at = power(second, r);
        for (const [cx, cy] of [[0, 0], [W, 0], [0, H], [W, H]]) {
          const [x, y] = apply(at, p, cx, cy);
          x0 = Math.min(x0, x);
          y0 = Math.min(y0, y);
          x1 = Math.max(x1, x);
          y1 = Math.max(y1, y);
        }
      }
      const pad = 2 / kx; // two pixels drawn, for the filtering at its edge
      x0 -= pad;
      y0 -= pad;
      x1 += pad;
      y1 += pad;
      const pw = Math.max(1, Math.ceil((x1 - x0) * kx)), ph = Math.max(1, Math.ceil((y1 - y0) * ky));
      const area = [x0, y0, pw / kx, ph / ky];
      const means = gpu.target(pw, ph);
      gpu.draw(MOTION, means, { ...base, u_full: [W, H], u_src: pic, u_first: 1, u_to: area, u_from: area, u_p: p, u_m: run.step.m, u_t: run.step.t, u_taps: FIRST, u_hasAcc: 0, u_acc: pic, u_add: [1, 1, 1], u_pic: pic, u_keep: [0, 0, 0] });
      gpu.draw(MOTION, out, { ...common, ...base, u_src: means, u_first: 0, u_to: [0, 0, W, H], u_from: area, u_m: second.m, u_t: second.t, u_taps: rest });
      gpu.release(means);
    }
    gpu.release(acc);
    acc = out;
  });
  gpu.release(pic);
  return acc!;
}

const motion: Effect = { shaders: [...TONED_SHADERS, MOTION], render };

export default motion;
