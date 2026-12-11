import { choice, type Effect, num } from "../engine/effect";
import { smooth, tunedColours } from "../engine/grid";
import { bloomHalo } from "../engine/gpu/tone";
import { LINEAR } from "../engine/helpers/oklab";
import { readGrid } from "../engine/helpers/read";

// CRT: a tube screen. Phosphor stripes (or slots), scanlines that swell with the light, a soft glow, and curved glass
// with rounded corners inside the bezel. Ported from his `drawCRT` with its Nov 29 fix (effects.js at dd71277): the
// tube's unlit glass keeps the Bezel's hue but never more light than a dead tube has, so a pale bezel frames a dark
// screen. The picture is read into a small grid of linear light on the CPU; the tube is drawn on the GPU, each pixel
// from the grid's two nearest scanlines, then bloomed.

/** The picture as the tube's lines carry it: linear light a cell, four floats, one ink in mono (a little darker in the mids). */
export function phosphors(grid: Uint8Array, tone: { contrast: number; light: number; invert: boolean }, mono: readonly number[] | null): Float32Array {
  const px = tunedColours(grid, tone), n = px.length / 3, P = new Float32Array(n * 4);
  for (let i = 0; i < n; i++) {
    const r = LINEAR[px[i * 3] | 0], g = LINEAR[px[i * 3 + 1] | 0], b = LINEAR[px[i * 3 + 2] | 0];
    if (mono) {
      const l = (0.2126 * r + 0.7152 * g + 0.0722 * b) ** 1.35;
      for (let c = 0; c < 3; c++) P[i * 4 + c] = mono[c] * l;
    } else {
      P[i * 4] = r;
      P[i * 4 + 1] = g;
      P[i * 4 + 2] = b;
    }
    P[i * 4 + 3] = 1;
  }
  return P;
}

const TUBE = `
uniform sampler2D u_lines;
uniform vec2 u_full;
uniform vec2 u_k;        // the glass's curve across and down
uniform float u_round;   // the screen's corner radius, full-size pixels
uniform float u_edge;    // how far in its edge darkens
uniform float u_scan;    // 0 lines too fine to show as lines .. 1
uniform float u_mask;    // the phosphor mask's strength
uniform bool u_slot;
uniform float u_gain;
uniform float u_bloom;
uniform vec3 u_bezel;    // sRGB 0..1
uniform vec3 u_glass;    // linear
float toSrgb(float v) { v = clamp(v, 0.0, 1.0); return v <= 0.0031308 ? v * 12.92 : 1.055 * pow(v, 1.0 / 2.4) - 0.055; }
float sigma(float c) { return 0.25 + 0.2 * min(c, 1.0); } // a brighter line is a wider beam
float beam(float c, float d) { float s = sigma(c); return exp(-d * d / (2.0 * s * s)); }
vec3 tube(vec2 P) {
  ivec2 grid = textureSize(u_lines, 0);
  vec2 cr = vec2(grid);
  vec2 q = P / u_full * 2.0 - 1.0;
  vec2 c = vec2(q.x * (1.0 + u_k.x * q.y * q.y), q.y * (1.0 + u_k.y * q.x * q.x)); // the curved glass
  vec2 e = abs(c) * u_full * 0.5 - (u_full * 0.5 - u_round);
  float ed = (e.x > 0.0 || e.y > 0.0 ? length(max(e, 0.0)) : max(e.x, e.y)) - u_round; // the rounded screen's edge distance
  float inside = clamp(0.5 - ed, 0.0, 1.0);
  if (inside <= 0.0) return u_bezel;
  vec2 s = (c * 0.5 + 0.5) * cr - 0.5;
  float i0 = floor(s.x), fx = s.x - i0;
  if (i0 < 0.0) { i0 = 0.0; fx = 0.0; } else if (i0 >= cr.x - 1.0) { i0 = cr.x - 2.0; fx = 1.0; }
  float j0 = floor(s.y), fy = s.y - j0;
  int ja = int(clamp(j0, 0.0, cr.y - 1.0)), jb = int(clamp(j0 + 1.0, 0.0, cr.y - 1.0)), i = int(i0);
  vec3 a = mix(texelFetch(u_lines, ivec2(i, ja), 0).rgb, texelFetch(u_lines, ivec2(i + 1, ja), 0).rgb, fx);
  vec3 b = mix(texelFetch(u_lines, ivec2(i, jb), 0).rgb, texelFetch(u_lines, ivec2(i + 1, jb), 0).rgb, fx);
  vec3 r = vec3(a.r * beam(a.r, fy) + b.r * beam(b.r, 1.0 - fy), a.g * beam(a.g, fy) + b.g * beam(b.g, 1.0 - fy), a.b * beam(a.b, fy) + b.b * beam(b.b, 1.0 - fy));
  vec3 f = mix(a, b, fy);
  if (u_scan < 1.0) {
    // lines too fine to show as lines: their mean, each beam's area (sigma * sqrt(2 pi))
    vec3 flat_ = f * (vec3(sigma(f.r), sigma(f.g), sigma(f.b)) * 2.5066);
    r = flat_ + (r - flat_) * u_scan;
  }
  vec3 m = vec3(1.0);
  if (u_mask > 0.0) {
    // the phosphor triads, a little finer than the lines; slots also break each stripe into staggered slots
    float ph = (s.x + 0.5) / 0.66, fr = fract(ph), am = 0.75 * u_mask;
    m = 1.0 - am * (1.0 - (0.5 + 0.5 * cos(6.2831853 * vec3(fr, fract(fr + 2.0 / 3.0), fract(fr + 1.0 / 3.0)))));
    if (u_slot) {
      float rf = fract((s.y + 0.5) / 0.66 + mod(floor(ph), 2.0) * 0.5);
      m *= 1.0 - 0.65 * u_mask * (1.0 - smooth01(0.03, 0.14, min(rf, 1.0 - rf)));
    }
  }
  float vig = inside * (0.74 + 0.26 * smooth01(0.0, u_edge, -ed)) * u_gain;
  // bloom: lit phosphors glow into the gaps, the brightest most, screened so a pale sky glows instead of burning out
  r *= m;
  r += u_bloom * f * f * (1.0 - r);
  vec3 lit = u_glass + r * vig;
  return vec3(toSrgb(lit.r), toSrgb(lit.g), toSrgb(lit.b)) * inside + u_bezel * (1.0 - inside);
}
void main() {
  vec2 k = u_full / u_size, P = gl_FragCoord.xy * k;
  vec3 col;
  // a pixel standing for several full-size ones (a draft) averages four points of its footprint
  if (k.x > 1.0 || k.y > 1.0) col = 0.25 * (tube(P + k * vec2(-0.25, -0.25)) + tube(P + k * vec2(0.25, -0.25)) + tube(P + k * vec2(-0.25, 0.25)) + tube(P + k * vec2(0.25, 0.25)));
  else col = tube(P);
  o_col = vec4(col, 1.0);
}`;

const SCREEN = `
uniform sampler2D u_src;
uniform sampler2D u_halo;
uniform float u_amount;
void main() {
  vec3 c = texelFetch(u_src, ivec2(gl_FragCoord.xy), 0).rgb, g = clamp(texture(u_halo, gl_FragCoord.xy / u_size).rgb, 0.0, 1.0);
  o_col = vec4(mix(c, 1.0 - (1.0 - c) * (1.0 - g), u_amount), 1.0);
}`;

const BLOOM = 0.6; // the tube's own glow, screened over it

const crtEffect: Effect = {
  shaders: [TUBE, SCREEN],
  render(gpu, input) {
    const { width: W, height: H } = input.full, { values, colours, tone } = input;
    const rows = Math.max(16, Math.round(num(values, "detail"))), cell = H / rows, cols = Math.max(16, Math.round(W / cell));
    const mono = !colours.original, mask = choice(values, "mask"), curve = num(values, "curve");
    const lines = gpu.upload(cols, rows, "rgba32f", phosphors(readGrid(gpu, input.source, cols, rows), tone, mono ? colours.ink.map((v) => LINEAR[Math.round(v)]) : null));
    const pitch = cell * 0.66, mStrength = mono || mask === "plain" ? 0 : smooth(2.6, 5, pitch), slot = mask === "slot";
    // the unlit glass: the bezel's hue, never more light than a dead tube's 2% (linear)
    const bezel = colours.paper, glassLin = bezel.map((v) => LINEAR[Math.round(v)]), glassY = 0.2126 * glassLin[0] + 0.7152 * glassLin[1] + 0.0722 * glassLin[2];
    const dim = glassY > 0.02 ? 0.02 / glassY : 1, kx = curve * 0.07;
    const drawn = gpu.target(input.size.width, input.size.height);
    gpu.draw(TUBE, drawn, {
      u_lines: lines,
      u_full: [W, H],
      u_k: [kx, (kx * W) / H],
      u_round: 0.035 * H * Math.min(1, curve * 3),
      u_edge: 0.1 * H * Math.min(1, curve * 3) + 1,
      u_scan: smooth(1.4, 3.2, cell),
      u_mask: mStrength,
      u_slot: slot,
      u_gain: 1.05 / (1 - 0.35 * mStrength) / (slot ? 1 - 0.15 * mStrength : 1),
      u_bloom: num(values, "bloom") * 0.5,
      u_bezel: bezel.map((v) => v / 255),
      u_glass: glassLin.map((v) => v * dim + 0.004),
    });
    gpu.release(lines);
    const halo = bloomHalo(gpu, drawn, 0), out = gpu.target(input.size.width, input.size.height);
    gpu.draw(SCREEN, out, { u_src: drawn, u_halo: halo, u_amount: BLOOM });
    gpu.release(drawn, halo);
    return out;
  },
};

export default crtEffect;
