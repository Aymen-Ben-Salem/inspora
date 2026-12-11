import { choice, type Effect, num } from "../engine/effect";
import { blur, clamp01 } from "../engine/grid";
import { DIFFUSE, threshold } from "../engine/helpers/cells";
import { averagedMain } from "../engine/helpers/averaged";
import { groundModel } from "../engine/helpers/ground";
import { LINEAR } from "../engine/helpers/oklab";
import { readGrid } from "../engine/helpers/read";
import { ghash, mulberry32 } from "../engine/random";

// Flip-dot: the picture set on a flip-dot sign, every disc flipped to its light face or its dark one, a few caught
// turning where the tone changes. Which face each disc shows is ported from his `drawFlipdot` with its Nov 29 fix
// (effects.js at dd71277): plain light stretched between its percentiles, the subject lifted off a plain ground,
// clean deep shadows and lights, then a threshold, an ordered matrix or Atkinson's diffusion. The sign itself is ours:
// his was measured from the one product in the post it came from (its disc size, the notch and stop pin of each
// face, the posts between the discs, the colours), so ours is a plain board of round discs in shallow sockets, with
// our own proportions, light and colours, and discs that turn about their horizontal axis. Drawn a pixel at a time on
// the GPU from a table of the discs.

/** A disc's radius and its socket's, in pitches. */
const DISC = 0.44, SOCKET = 0.485;

/** The light per disc, 0..1, before Contrast and Light: plain light, stretched, lifted off a plain ground, its deep shadows and lights cleaned. */
export function discLight(grid: ArrayLike<number>, cols: number, rows: number): Float32Array {
  const n = cols * rows, T = new Float32Array(n), hist = new Uint32Array(256);
  for (let i = 0; i < n; i++) {
    const l = (0.2126 * LINEAR[grid[i * 4]] + 0.7152 * LINEAR[grid[i * 4 + 1]] + 0.0722 * LINEAR[grid[i * 4 + 2]]) ** (1 / 2.2);
    T[i] = l;
    hist[Math.min(255, (l * 255) | 0)]++;
  }
  let lo = 0, hi = 255;
  for (let c = 0; lo < 255 && (c += hist[lo]) < n * 0.01; ) lo++;
  for (let c = 0; hi > 0 && (c += hist[hi]) < n * 0.01; ) hi--;
  const span = Math.max(0.25, (hi - lo) / 255), a0 = Math.min(lo / 255, 1 - span);
  for (let i = 0; i < n; i++) T[i] = clamp01((T[i] - a0) / span);
  // on a plain ground the light becomes the distance from it, so a subject turns light on dark; a dark subject on a light
  // ground already reads and is left; elsewhere a mild, wide local contrast keeps a subject apart from a backdrop
  const { k, distance } = groundModel(T, cols, rows);
  let lifted: Float32Array | null = null;
  if (distance) {
    lifted = Float32Array.from(T, (t, i) => t + (distance[i] - t) * k);
    let sa = 0, sn = 0, ga = 0, gn = 0;
    for (let i = 0; i < n; i++)
      if (lifted[i] > 0.5) {
        sa += T[i];
        sn++;
      } else if (lifted[i] < 0.15) {
        ga += T[i];
        gn++;
      }
    if (sn && gn && sa / sn < ga / gn - 0.12) lifted = null;
  }
  if (lifted) T.set(lifted);
  else if (rows > 8) {
    const r = Math.max(1, Math.round(Math.min(cols, rows) * 0.08)), B = blur(blur(T, cols, rows, r), cols, rows, r);
    for (let i = 0; i < n; i++) T[i] = clamp01(T[i] + 0.4 * (T[i] - B[i]));
  }
  for (let i = 0; i < n; i++) {
    const v = clamp01((T[i] - 0.1) / 0.78);
    T[i] = 0.4 * v + 0.6 * v * v * (3 - 2 * v);
  }
  return T;
}

/** Which face each disc shows, 1 light: from its tone (after Contrast, Light and Invert) by the method, at `level`. */
export function faces(T: Float32Array, cols: number, rows: number, method: string, level: number): Uint8Array {
  const n = cols * rows, on = new Uint8Array(n);
  if (method === "threshold") for (let i = 0; i < n; i++) on[i] = T[i] >= level ? 1 : 0;
  else if (method === "ordered") {
    const th = threshold("bayer");
    for (let y = 0, k = 0; y < rows; y++) for (let c = 0; c < cols; c++, k++) on[k] = T[k] + (th(c, y) - 0.5) * 0.9 >= level ? 1 : 0;
  } else {
    // Atkinson drops a quarter of the error, so the lights and the shadows stay clean, as on a real sign
    const e = Float32Array.from(T);
    for (let y = 0, k = 0; y < rows; y++)
      for (let c = 0; c < cols; c++, k++) {
        const v = e[k] >= level ? 1 : 0, err = e[k] - v;
        on[k] = v;
        for (const [dx, dy, w] of DIFFUSE.atkinson) if (c + dx >= 0 && c + dx < cols && y + dy < rows) e[k + dy * cols + dx] += err * w;
      }
  }
  return on;
}

/**
 * The discs caught turning, from the seeded sequence: where the softened tone is near the threshold and a neighbour
 * shows the other face, a share `flip` of them, each squeezed to 0.35..0.8 of its height, turning one way or the other.
 */
export function turning(T: Float32Array, on: Uint8Array, cols: number, rows: number, level: number, flip: number, seed: number): Float32Array {
  const random = mulberry32(seed * 977 + 13), B = blur(T, cols, rows, 1), turn = new Float32Array(cols * rows);
  if (flip > 0)
    for (let y = 0, k = 0; y < rows; y++)
      for (let c = 0; c < cols; c++, k++) {
        if (Math.abs(B[k] - level) > 0.2) {
          random();
          continue;
        }
        const f = on[k], edge = (c > 0 && on[k - 1] !== f) || (c < cols - 1 && on[k + 1] !== f) || (y > 0 && on[k - cols] !== f) || (y < rows - 1 && on[k + cols] !== f);
        if (edge && random() < flip) turn[k] = (0.35 + 0.45 * random()) * (random() < 0.5 ? -1 : 1);
      }
  return turn;
}

// One pixel of the full render: the housing with its socket, the disc's shadow, then the disc, or one caught turning
// (its far face and its edge showing past it)
const SIGN = `
uniform sampler2D u_discs;   // face (1 light), turn (signed squeeze, 0 none), and a little difference in tone
uniform vec2 u_full;
uniform float u_pitch;
uniform float u_left;
uniform vec3 u_light;        // the faces and the housing, bytes
uniform vec3 u_dark;
uniform vec3 u_housing;
const float DISC = ${DISC}, SOCKET = ${SOCKET};
float cover(float sdf) { return clamp(0.5 - sdf, 0.0, 1.0); }
// a face, lit from the upper left, a little darker toward its rim; q in pixels from the disc's centre
vec3 face(vec3 c, vec2 q, float R, float tone) {
  float lit = clamp(-(q.x + q.y) / (2.0 * R), -1.0, 1.0), rim = smooth01(0.8 * R, R, length(q));
  return c * tone * (1.0 + 0.07 * lit) * (1.0 - 0.12 * rim);
}
vec3 shade(vec2 at) {
  vec2 P = at + 0.5;
  float p = u_pitch, R = DISC * p, cx = (P.x - u_left) / p;
  vec2 cell = vec2(floor(cx), floor(P.y / p)), q = (vec2(cx, P.y / p) - cell - 0.5) * p;
  ivec2 n = textureSize(u_discs, 0);
  vec3 col = u_housing / 255.0;
  // the socket: a shallow recess, shadowed at its top left, lit at its bottom right lip
  float s = length(q) - SOCKET * p, lip = clamp((q.x + q.y) / (2.0 * SOCKET * p), -1.0, 1.0);
  col = mix(col, col * 0.62, cover(s));
  col = mix(col, col * (lip < 0.0 ? 0.7 : 1.35) + vec3(0.012), cover(abs(s) - 0.035 * p) * abs(lip) * 0.6);
  if (cell.x < 0.0 || cell.x >= float(n.x) || cell.y >= float(n.y)) return col;
  vec4 d = texelFetch(u_discs, ivec2(cell), 0);
  bool light = d.r > 0.5;
  float t = d.g, sq = t == 0.0 ? 1.0 : abs(t), side = sign(t);
  // the shadow, soft, below and to the right
  vec2 off = vec2(0.035, 0.055) * p;
  float sh = 1.0 - smooth01(-0.06 * p, 0.06 * p, length(vec2(q.x - off.x, (q.y - off.y) / sq)) - R);
  col *= 1.0 - 0.55 * sh;
  vec3 near = light ? u_light : u_dark, far = light ? u_dark : u_light;
  if (t != 0.0) {
    // turning about its horizontal axis: squeezed to sq of its height; past its rim, its edge, then a sliver of its other face
    float th = 0.14 * R * sqrt(1.0 - sq * sq);
    vec2 qf = vec2(q.x, (q.y - side * th * 2.1) / sq), qe = vec2(q.x, (q.y - side * th) / sq);
    col = mix(col, far / 255.0 * (light ? 0.45 : 0.8), cover((length(qf) - R) * sq));
    col = mix(col, min(u_housing / 255.0 * 1.6 + 0.08, 1.0), cover((length(qe) - R) * sq));
  }
  vec2 qn = vec2(q.x, q.y / sq);
  vec3 c = face(near / 255.0, qn, R, d.b * (t == 0.0 ? 1.0 : 0.55 + 0.4 * sq));
  float edge = cover(abs(length(qn) * sq - R * sq) - 0.4) * (light ? 0.35 : 0.25); // the cut edge, a pixel thin
  return mix(col, c * (1.0 - edge), cover((length(qn) - R) * sq));
}
${averagedMain("shade")}`;

const flipdotEffect: Effect = {
  shaders: [SIGN],
  render(gpu, input) {
    const { width: W, height: H } = input.full, { values, tone, colours } = input;
    const rows = Math.max(2, Math.round(num(values, "detail"))), pitch = H / rows, cols = Math.max(2, Math.ceil(W / pitch - 0.02)), level = num(values, "level");
    const T = discLight(readGrid(gpu, input.source, cols, rows), cols, rows);
    for (let i = 0; i < T.length; i++) {
      const v = clamp01((T[i] - 0.5) * tone.contrast + 0.5 + tone.light);
      T[i] = tone.invert ? 1 - v : v;
    }
    const on = faces(T, cols, rows, choice(values, "method"), level), turn = turning(T, on, cols, rows, level, num(values, "flip"), input.seed);
    const table = new Float32Array(cols * rows * 4);
    for (let k = 0; k < on.length; k++) {
      // die-cut discs are never quite alike: each a hair lighter or darker
      table.set([on[k], turn[k], 0.97 + 0.06 * ghash(k % cols, Math.floor(k / cols), input.seed), 0], k * 4);
    }
    const discs = gpu.upload(cols, rows, "rgba32f", table), out = gpu.target(input.size.width, input.size.height);
    gpu.draw(SIGN, out, { u_discs: discs, u_full: [W, H], u_pitch: pitch, u_left: (W - cols * pitch) / 2, u_light: colours.ink, u_dark: colours.ink2, u_housing: colours.paper });
    gpu.release(discs);
    return out;
  },
};

export default flipdotEffect;
