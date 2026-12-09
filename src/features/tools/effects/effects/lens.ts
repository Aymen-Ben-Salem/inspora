import { type Effect, type EffectInput, choice, num } from "../engine/effect";
import type { Gpu, Surface } from "../engine/gpu/gpu";
import { blur3 } from "../engine/gpu/passes";
import { blur } from "../engine/grid";
import { readGrid } from "../engine/helpers/read";
import { type Subject, subjectGrid, subjectOf } from "../engine/helpers/subject";
import { TONED_SHADERS, tonedPicture } from "../engine/helpers/toned";
import { mulberry32 } from "../engine/random";

// Lens: a glass object resting on the picture and bending it: an orb, a pill, a ring or a scatter of bubbles. Each
// is a height over the picture: the picture under it shrinks toward its middle as the glass thickens and shifts down
// its slope (Bend), red and blue parting along the slope (Rainbow); a key light up left and a faint fill low right
// catch its curve, the rim brightens, and its shadow falls just below. Frost softens what the glass shows; Behind
// leaves the picture round it as it is, dims it or blurs it. Place › Auto rests the glass against the subject's edge,
// a sixth of it over the subject and off its finest detail, and eases back to the middle on a busy picture; Place ›
// Point is Across and Down.
//
// Ported from his `drawLens` at its final version (the Nov 29 fix, effects.js at dd71277).

const MAX_BLOBS = 9;
const SHAPES: Readonly<Record<string, number>> = { orb: 0, bubbles: 0, pill: 1, ring: 2 };

const LENS = `
uniform sampler2D u_pic;
uniform sampler2D u_soft;
uniform vec2 u_full;
uniform int u_shape;
uniform int u_blobs;
uniform vec3 u_blob[${MAX_BLOBS}];
uniform vec3 u_pill;
uniform float u_r;
uniform float u_refract;
uniform float u_bend;
uniform float u_sp;
uniform float u_frost;
uniform float u_rim;
uniform float u_shadow;
uniform float u_shadowK;
uniform int u_back;
vec3 pic(vec2 X) { return textureLod(u_pic, (X + 0.5) / u_full, 0.0).rgb * 255.0; }
vec3 soft(vec2 X) { return textureLod(u_soft, (X + 0.5) / u_full, 0.0).rgb * 255.0; }
vec3 seen(vec2 X) { return u_frost > 0.0 ? pic(X) * (1.0 - u_frost) + soft(X) * u_frost : pic(X); }
// the glass's height at X, 0 off it, and the middle of the piece that stands highest there (u_blob: its middle and radius)
float heightAt(vec2 X, out vec2 centre) {
  float best = 0.0;
  centre = vec2(0.0);
  for (int b = 0; b < ${MAX_BLOBS}; b++) {
    if (b >= u_blobs) break;
    vec3 B = u_blob[b];
    vec2 d = X - B.xy;
    float h = 0.0;
    if (u_shape == 1) { // a pill: a stadium (u_pill: its half length, half height and how wide its rounded rim is)
      float dd = length(vec2(max(abs(d.x) - (u_pill.x - u_pill.y), 0.0), abs(d.y))) - u_pill.y;
      if (dd < 0.0) { float t = clamp(-dd / u_pill.z, 0.0, 1.0); h = sqrt(t * (2.0 - t)) * 0.5; }
    } else if (u_shape == 2) { // a ring
      float t = (length(d) - B.z * 0.72) / (B.z * 0.28);
      if (abs(t) < 1.0) h = sqrt(1.0 - t * t) * 0.6;
    } else { // an orb, or a bubble
      float q = dot(d, d) / (B.z * B.z);
      if (q < 1.0) h = sqrt(1.0 - q);
    }
    if (h > best) { best = h; centre = B.xy; }
  }
  return best;
}
float heightAt(vec2 X) { vec2 c; return heightAt(X, c); }
void main() {
  vec2 X = gl_FragCoord.xy * u_full / u_size - 0.5, centre;
  float h = heightAt(X, centre);
  if (h <= 0.0) { // off the glass: the picture, perhaps dimmed or blurred, and the glass's shadow just below
    float f = u_back == 1 ? 0.55 : 1.0;
    vec2 S = X - vec2(0.0, u_shadow);
    if (S.y >= 0.0 && heightAt(S) > 0.0) f *= 1.0 - 0.22 * u_shadowK;
    o_col = vec4(clamp((u_back == 2 ? soft(X) : pic(X)) * f, 0.0, 255.0) / 255.0, 1.0);
    return;
  }
  // the slope, from the heights a pixel either side (the frame's edge pixel reads itself)
  vec2 g = vec2(heightAt(vec2(min(X.x + 1.0, u_full.x - 1.0), X.y)) - heightAt(vec2(max(X.x - 1.0, 0.0), X.y)),
                heightAt(vec2(X.x, min(X.y + 1.0, u_full.y - 1.0))) - heightAt(vec2(X.x, max(X.y - 1.0, 0.0)))) * 0.5;
  float slope = length(g) * u_r;
  vec2 o = -g * u_r;
  if (length(o) > 0.95) o *= 0.95 / length(o);
  vec2 F = centre + (X - centre) * (1.0 - u_refract * 0.55 * h) - o * u_bend * 0.6, E = o * u_bend * u_sp;
  vec3 c = vec3(seen(F + E).r, seen(F).g, seen(F - E).b);
  // Blinn: a key light up left, a faint fill low right; the rim brighter
  float nz = 1.0 / sqrt(1.0 + slope * slope);
  vec2 n = -g * u_r * nz;
  float spec = pow(max(0.0, dot(vec3(n, nz), vec3(-0.235, -0.287, 0.929))), 90.0) * 1.6 + pow(max(0.0, dot(vec3(n, nz), vec3(0.3, 0.45, 0.84))), 30.0) * 0.25;
  float hl = min(1.0, spec * 1.2 * u_rim + (1.0 - nz) * (1.0 - nz) * u_rim * 0.9);
  c += (255.0 - c) * hl;
  c *= (1.0 - 0.32 * pow(1.0 - nz, 1.5)) * (1.0 + 0.25 * max(0.0, n.y) * nz * u_rim);
  o_col = vec4(clamp(c, 0.0, 255.0) / 255.0, 1.0);
}`;

const places = new WeakMap<Subject, Map<string, [number, number]>>();

/**
 * Where Place › Auto rests the glass, in fractions of the frame: against the subject's edge, about a sixth of the glass
 * over it, off its finest detail (an eye, a mouth), low rather than high, a little toward the middle; the middle itself
 * on a busy picture. `rr` is the glass's radius over the frame's height.
 */
function autoPlace(subject: Subject, grid: Uint8Array, aspect: number, rr: number): [number, number] {
  let byShape = places.get(subject);
  if (!byShape) places.set(subject, (byShape = new Map()));
  const key = `${aspect}|${rr}`, hit = byShape.get(key);
  if (hit) return hit;
  const S = subject, a = aspect, C = S.cols, Rw = S.rows, n = C * Rw, Lm = new Float32Array(n);
  for (let k = 0; k < n; k++) Lm[k] = (0.2126 * grid[k * 4] + 0.7152 * grid[k * 4 + 1] + 0.0722 * grid[k * 4 + 2]) / 255;
  const Lb = blur(Lm, C, Rw, 2), Dt = new Float32Array(n);
  let dT = 0;
  for (let k = 0; k < n; k++) {
    Dt[k] = Math.abs(Lm[k] - Lb[k]) * S.mask[k];
    dT += Dt[k];
  }
  let best = 1e9, bx = 0.5, by = 0.5;
  for (let j = 0; j <= 12; j++) {
    for (let i = 0; i <= 20; i++) {
      const px = rr / a + 0.03 + ((1 - (2 * rr) / a - 0.06) * i) / 20, py = rr + 0.04 + ((1 - 2 * rr - 0.08) * j) / 12;
      let c = 0, t = 0, core = 0, dd = 0;
      for (let jj = 0, k = 0; jj < Rw; jj++) {
        for (let ii = 0; ii < C; ii++, k++) {
          const dx = ((ii + 0.5) / C - px) * a, dy = (jj + 0.5) / Rw - py, d2 = dx * dx + dy * dy;
          if (d2 < rr * rr) {
            t++;
            c += S.mask[k];
            dd += Dt[k];
            if (d2 < rr * rr * 0.16) core += S.mask[k];
          }
        }
      }
      const cov = t ? c / t : 0, cc = t ? core / Math.max(1, t * 0.16) : 0;
      const e = Math.abs(cov - 0.16) * 4 + cc * 4 + (dT > 0 ? (dd / dT) * 8 : 0) + Math.max(0, S.cy - py) * 0.5 + Math.hypot((px - 0.5) * a, py - 0.5) * 0.3;
      if (e < best) {
        best = e;
        bx = px;
        by = py;
      }
    }
  }
  const place: [number, number] = [0.5 + (bx - 0.5) * S.conf, 0.5 + (by - 0.5) * S.conf];
  byShape.set(key, place);
  return place;
}

/**
 * The toned picture softened by about `q` pixels of the full render: shrunk to a third of that, three box blurs of 2
 * there, read back up bilinear. The picture itself under 1.5 pixels.
 */
function softened(gpu: Gpu, input: EffectInput, q: number): Surface {
  const { width: W, height: H } = input.full;
  if (Math.max(1, q) < 1.5) return tonedPicture(gpu, input);
  const small = tonedPicture(gpu, input, Math.max(2, Math.ceil((W / q) * 3)), Math.max(2, Math.ceil((H / q) * 3)));
  const soft = blur3(gpu, small, 2);
  gpu.release(small);
  return soft;
}

function render(gpu: Gpu, input: EffectInput): Surface {
  const { width: W, height: H } = input.full, { values } = input, m = Math.min(W, H), R = num(values, "size") * 0.42 * m;
  let fx = num(values, "cx"), fy = num(values, "cy");
  if (choice(values, "aim") !== "point") {
    const { cols, rows } = subjectGrid(input.full);
    [fx, fy] = autoPlace(subjectOf(gpu, input.source, input.full), readGrid(gpu, input.source, cols, rows), W / H, R / H);
  }
  const shape = choice(values, "shape"), cx = fx * W, cy = fy * H, blobs = new Float32Array(MAX_BLOBS * 3);
  let count = 1;
  if (shape === "bubbles") {
    const r = mulberry32(input.seed * 31 + 5);
    count = 5 + Math.round(r() * 4);
    for (let i = 0; i < count; i++) blobs.set([cx + (r() - 0.5) * W * 0.8, cy + (r() - 0.5) * H * 0.8, R * (0.25 + r() * 0.55)], i * 3);
  } else blobs.set([cx, cy, R]);
  const frost = num(values, "frost"), back = choice(values, "back"), refract = num(values, "refract");
  const pic = tonedPicture(gpu, input);
  const soft = frost > 0 || back === "blur" ? softened(gpu, input, m * (0.006 + 0.03 * Math.max(frost, back === "blur" ? 0.6 : 0))) : null;
  const out = gpu.target(input.size.width, input.size.height);
  gpu.draw(LENS, out, {
    u_pic: pic,
    u_soft: soft ?? pic,
    u_full: [W, H],
    u_shape: SHAPES[shape] ?? 0,
    u_blobs: count,
    u_blob: blobs,
    u_pill: [R * 1.55, R * 0.6, Math.max(2, R * 0.3)],
    u_r: R,
    u_refract: refract,
    u_bend: refract * R * 0.9,
    u_sp: num(values, "disperse") * 0.12,
    u_frost: frost,
    u_rim: num(values, "rim"),
    u_shadow: Math.round(R * 0.09),
    u_shadowK: shape === "bubbles" ? 0.6 : 1,
    u_back: back === "dim" ? 1 : back === "blur" ? 2 : 0,
  });
  gpu.release(pic, soft);
  return out;
}

const lens: Effect = { shaders: [...TONED_SHADERS, LENS], render };

export default lens;
