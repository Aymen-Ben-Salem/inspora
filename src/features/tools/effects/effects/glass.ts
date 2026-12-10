import { choice, type Effect, type EffectInput, num } from "../engine/effect";
import { LUT8, lutUniform } from "../engine/gpu/glsl";
import type { Gpu, Surface } from "../engine/gpu/gpu";
import { resize, sample } from "../engine/gpu/passes";
import { smooth } from "../engine/grid";
import { softened } from "../engine/helpers/soft";

// Glass: the picture behind a pane of patterned glass. Reeded has its own lens across each rib; the others (Glass
// brick, Rain, Ripple, Flemish, Hammered, Frosted) are height maps of the pane's surface whose slope bends the
// picture. Frost blurs what is behind, Split pulls red and blue apart, Highlight is light from the upper left.
// Blinds are clear slats all bent along one slow wave, the picture carried along it: across a slat the picture is
// squeezed (Depth), so an edge comes back in the slats beside it as tapering teeth while a flat colour shows nothing;
// Frost rounds off the drop at each seam, Split parts red and blue with the shift, Highlight is a thin light line
// after each seam. Ported from his `drawPane`, `drawReeded`, `drawGlass` and `drawBlinds` at their final versions
// (effects.js at dd71277). Blinds' wave and the slats it opens with are our own: his wave and slat count were
// measured from the post it came from.

/** Per glass: its cell's scale against Ribs, how far the slope bends the picture, how much it shades, how much light it catches. */
const TYPES: Readonly<Record<string, readonly [number, number, number, number]>> = {
  brick: [2.4, 2, 0.14, 0.4],
  rain: [1.6, 3.2, 0.1, 0.45],
  ripple: [1.3, 0.5, 0.2, 0.8],
  flemish: [3, 2.4, 0.2, 0.5],
  hammered: [0.9, 1.6, 0.12, 0.4],
  frosted: [0.35, 1.2, 0.05, 0.15],
};
const TYPE_CODES: Readonly<Record<string, number>> = { brick: 0, rain: 1, ripple: 2, flemish: 3, hammered: 4, frosted: 5 };
const PROFILES: Readonly<Record<string, number>> = { round: 0, fluted: 1, prism: 2 };

const FROST = `
uniform sampler2D u_base;
uniform sampler2D u_soft;
uniform float u_alpha;
void main() {
  vec3 base = texelFetch(u_base, ivec2(gl_FragCoord.xy), 0).rgb, soft = texture(u_soft, gl_FragCoord.xy / u_size).rgb;
  o_col = vec4(mix(base, soft, u_alpha), 1.0);
}`;

/**
 * The picture behind the pane at the size drawn, blurred by Frost: a small copy (q full-size pixels a texel) brought
 * back up in two smooth steps and laid over it, a soft frost first and a full one past a third.
 */
function behind(gpu: Gpu, input: EffectInput, frost: number, q: number): Surface {
  const base = sample(gpu, input.source, input.size.width, input.size.height);
  if (!(frost > 0)) return base;
  const { width: W, height: H } = input.full;
  const small = sample(gpu, input.source, Math.ceil(W / q), Math.ceil(H / q));
  const soft = resize(gpu, small, Math.ceil((2 * W) / q), Math.ceil((2 * H) / q));
  const out = gpu.target(input.size.width, input.size.height);
  gpu.draw(FROST, out, { u_base: base, u_soft: soft, u_alpha: smooth(0, 0.35, frost) });
  gpu.release(base, small, soft);
  return out;
}

/** Reading the picture behind at a point of the full render (pixel centres at whole numbers), as bytes. */
const READ = `
${LUT8}
uniform sampler2D u_base;
uniform vec2 u_full;
vec3 behind(vec2 X) { return bilin(u_base, (X + 0.5) * u_size / u_full).rgb * 255.0; }
`;

const REEDED = `
${READ}
uniform vec2 u_n;
uniform float u_p;
uniform float u_o0;
uniform int u_profile;
uniform float u_depth;
uniform float u_split;
uniform float u_highlight;
uniform float u_gw;
const float PI = 3.141592653589793;
// across a rib, t from -1 to 1 in 1024 steps, as his tables: where the lens reads, how far red and blue part, the shade and the light
void rib(float f, out float off, out float dis, out float sh, out float sp) {
  float t = ((floor(f * 1024.0) + 0.5) / 1024.0) * 2.0 - 1.0, ta = abs(t), dp = u_depth;
  float w = u_profile == 2 ? t * (1.0 - 0.5 * dp) - sign(t) * dp * 0.9
    : (1.0 - 2.6 * dp) * (t + ((u_profile == 1 ? (2.0 / PI) * asin(t) : sin(PI / 2.0 * t)) - t) * smooth01(0.0, 0.3, dp));
  off = ((w - t) / 2.0) * u_p;
  dis = u_split * 0.07 * u_p * t * (0.35 + ta * ta) * (u_profile == 2 ? 1.0 : 1.0 + dp);
  float lam = u_profile == 2 ? (t < 0.0 ? 1.06 : 0.9) : 0.86 + 0.24 * (-0.5 * t + 0.86 * sqrt(max(0.0, 1.0 - t * t))); // a cylinder lit from the upper left
  sh = (1.0 + (lam - 1.0) * (0.4 + 0.6 * dp)) * (1.0 - 0.45 * (0.5 + 0.5 * dp) * (1.0 - smooth01(0.0, u_gw * 2.4, 1.0 - ta))); // and the dark groove
  sp = u_highlight * (0.62 * exp(-pow((t + 0.52) / 0.085, 2.0)) + 0.26 * exp(-pow((t + 0.42) / 0.3, 2.0)) + 0.12 * exp(-pow((t - 0.62) / 0.16, 2.0)));
}
vec3 seen(vec2 X, float f) {
  float off, dis, sh, sp;
  rib(f, off, dis, sh, sp);
  vec2 s = X + off * u_n, d = dis * u_n;
  vec3 c = vec3(lut8(behind(s + d).r), lut8(behind(s).g), lut8(behind(s - d).b)) * sh;
  float l = sp * (0.45 + 0.00064 * (c.r + c.g + c.g + c.b)); // a bright scene behind lights the rib more
  return c + (255.0 - c) * l;
}
void main() {
  vec2 X = gl_FragCoord.xy * u_full / u_size - 0.5;
  float u = (X.x * u_n.x + X.y * u_n.y - u_o0) / u_p, f = u - floor(u), hp = 0.5 / u_p;
  vec3 c = seen(X, f);
  if (f < hp || f > 1.0 - hp) { // within half a pixel of a seam: half of the neighbour rib too, so a slanted seam has no steps
    float w = 0.5 - (f < hp ? f : 1.0 - f) * u_p;
    c = mix(c, seen(X, f < hp ? 1023.5 / 1024.0 : 0.5 / 1024.0), w);
  }
  o_col = vec4(clamp(c, 0.0, 255.0) / 255.0, 1.0);
}`;

const PANE = `
${READ}
uniform sampler2D u_noise;
uniform int u_type;
uniform vec2 u_rot;
uniform float u_p;
uniform float u_gw;
uniform vec3 u_k;
uniform float u_bend;
uniform float u_cap;
uniform float u_depth;
uniform float u_hl;
uniform float u_sp;
uniform float u_milk;
// the pane's height at a point (cells turned by the angle round the middle) and its own shade (grout, a drop's rim)
vec2 pane(vec2 X) {
  vec2 d = X - u_full / 2.0;
  float u = (d.x * u_rot.x + d.y * u_rot.y) / u_p, v = (d.y * u_rot.x - d.x * u_rot.y) / u_p, h = 0.0, shade = 1.0;
  if (u_type == 0) { // glass brick: a pillow lens in each block, grout between
    float fu = u - floor(u), fv = v - floor(v), e = min(min(fu, 1.0 - fu), min(fv, 1.0 - fv));
    h = smooth01(u_gw, u_gw + 0.1, e) * (0.25 + 0.5 * (1.0 - 2.0 * ((fu - 0.5) * (fu - 0.5) + (fv - 0.5) * (fv - 0.5))));
    if (e < u_gw * 1.6) shade = 0.7 + 0.3 * smooth01(u_gw * 0.4, u_gw * 1.6, e);
  } else if (u_type == 1 || u_type == 4) { // rain, hammered: the nearest of jittered points, one a cell (rain: rows offset by half)
    int j0 = int(floor(v));
    float best = 9.0, sm = 0.0;
    ivec2 drop = ivec2(0);
    for (int j = j0 - 1; j <= j0 + 1; j++) {
      float uu = u_type == 1 ? u + float(j & 1) * 0.5 : u;
      int i0 = int(floor(uu));
      for (int i = i0 - 1; i <= i0 + 1; i++) {
        float px = float(i) + 0.5 + (ghash(i, j, 1) - 0.5) * 0.6, py = float(j) + 0.5 + (ghash(i, j, 2) - 0.5) * 0.6;
        float d2 = (uu - px) * (uu - px) + (v - py) * (v - py);
        if (u_type == 4) sm += exp(-7.0 * d2);
        else if (ghash(i, j, 4) < 0.65 && d2 < best) { best = d2; drop = ivec2(i, j); } // two drops in three cells
      }
    }
    if (u_type == 1) { // a dome, a faint rim
      // The nearest drop's size, of mixed sizes, is read here from its cell, not kept from the loop: Chrome's Direct3D 11
      // compiler (Windows) squared a radius set in the loop as if it were 0 or 1, and drew every drop nearly twice as wide.
      float br = 0.16 + 0.24 * ghash(drop.x, drop.y, 3), r2 = br * br;
      if (best < r2) { h = sqrt(r2 - best); shade = 1.0 - 0.14 * smooth01(0.7, 1.0, sqrt(best) / br); }
    } else h = log(sm + 1e-6) / 7.0 * 0.5; // a soft bowl round each point: dents that meet in rounded ridges
  } else if (u_type == 2) h = 0.12 * sin(2.0 * 3.141592653589793 * length(vec2(u, v)));
  else if (u_type == 3) h = 0.6 * vnoise(u_noise, vec2(u * 0.7 + 11.0, v * 0.4 + 5.0)) + 0.28 * vnoise(u_noise, vec2(u * 1.5 + 3.0, v * 0.9 + 17.0));
  else h = 0.22 * vnoise(u_noise, vec2(u, v) * 3.1) + 0.12 * vnoise(u_noise, vec2(u * 7.3 + 9.0, v * 7.3 + 4.0)) + 0.06 * vnoise(u_noise, vec2(u, v) * 15.0);
  return vec2(h, shade);
}
void main() {
  vec2 X = gl_FragCoord.xy * u_full / u_size - 0.5, last = u_full - 1.0;
  // the slope, in height a cell, from the full render's neighbouring pixels (the edge's own where there is none)
  float hl = pane(vec2(X.x > 0.0 ? X.x - 1.0 : X.x, X.y)).x, hr = pane(vec2(X.x < last.x ? X.x + 1.0 : X.x, X.y)).x;
  float hu = pane(vec2(X.x, X.y > 0.0 ? X.y - 1.0 : X.y)).x, hd = pane(vec2(X.x, X.y < last.y ? X.y + 1.0 : X.y)).x;
  float sx = (hr - hl) * 0.5 * u_p, sy = (hd - hu) * 0.5 * u_p;
  vec2 o = vec2(sx, sy) * u_bend;
  float m = length(o);
  if (m > u_cap) o *= u_cap / m;
  vec2 F = X - o, e = o * u_sp;
  float f = (0.55 * sx + 0.65 * sy) / sqrt(1.0 + sx * sx + sy * sy); // facing the light
  float sh = pane(X).y * (1.0 + u_k.y * clamp(f, -1.0, 1.0) * min(1.0, u_depth * 2.0)), s = smooth01(0.18, 0.75, f), l = u_hl * u_k.z * s * s;
  vec3 c = vec3(lut8(behind(F - e).r), lut8(behind(F).g), lut8(behind(F + e).b)) * sh;
  c += (255.0 - c) * l;
  c += (vec3(236.0, 238.0, 240.0) - c) * u_milk; // a frosted pane goes milky as it frosts
  o_col = vec4(clamp(c, 0.0, 255.0) / 255.0, 1.0);
}`;

function reeded(gpu: Gpu, input: EffectInput): Surface {
  const { width: W, height: H } = input.full, { values } = input;
  const a = (num(values, "angle") * Math.PI) / 180, nx = Math.cos(a), ny = Math.sin(a), p = (Math.abs(nx) * W + Math.abs(ny) * H) / num(values, "ribs");
  const frost = num(values, "frost"), base = behind(gpu, input, frost, Math.max(2, p * (0.03 + 0.3 * frost)));
  const out = gpu.target(input.size.width, input.size.height);
  gpu.draw(REEDED, out, {
    u_lut: lutUniform(input.tone),
    u_base: base,
    u_full: [W, H],
    u_n: [nx, ny],
    u_p: p,
    u_o0: (W / 2) * nx + (H / 2) * ny - p / 2, // a rib sits centred in the frame
    u_profile: PROFILES[choice(values, "profile")] ?? 0,
    u_depth: num(values, "depth"),
    u_split: num(values, "split"),
    u_highlight: num(values, "highlight"),
    u_gw: Math.max(0.6, H / 1400) / p, // the groove where two ribs meet: about a pixel at any size
  });
  gpu.release(base);
  return out;
}

const BLINDS = `
${LUT8}
uniform sampler2D u_base;
uniform vec2 u_full;
uniform vec2 u_n;
uniform float u_p;
uniform float u_amp;
uniform float u_kw;
uniform float u_c;
uniform float u_z;
uniform float u_split;
uniform float u_depth;
uniform float u_hl;
vec3 behind(vec2 X) { return bilin(u_base, (X + 0.5) * vec2(textureSize(u_base, 0)) / u_full).rgb * 255.0; }
// step i of 1024 across a slat: how far it reads along the bent normal (a sawtooth whose drop Frost rounds off), how
// far red and blue part, how it shades and how much light it catches
vec4 slat(float i) {
  float f = (i + 0.5) / 1024.0, z = u_z;
  float q = f < z ? smooth01(0.0, 1.0, f / z) * (z - 0.5) : f > 1.0 - z ? smooth01(0.0, 1.0, (1.0 - f) / z) * (0.5 - z) : f - 0.5;
  float off = u_c * u_p * q, light = u_hl * (0.22 * exp(-pow((f - 0.08) / 0.05, 2.0)) + 0.08 * exp(-pow((f - 0.3) / 0.2, 2.0)));
  return vec4(off, off * u_split * 0.45, 1.0 + (0.4 + 0.6 * u_depth) * 0.008 * (1.0 - 2.0 * f), light);
}
vec3 look(float i, vec2 w, vec2 m) {
  vec4 s = slat(i);
  vec2 S = w + s.x * m;
  vec3 c = vec3(lut8(behind(S + s.y * m).r), lut8(behind(S).g), lut8(behind(S - s.y * m).b)) * s.z;
  return c + (255.0 - c) * s.w * (0.45 + 0.00064 * (c.r + c.g + c.g + c.b));
}
void main() {
  vec2 X = gl_FragCoord.xy * u_full / u_size - 0.5, d = X - u_full * 0.5, t = vec2(-u_n.y, u_n.x);
  float ph = u_kw * dot(d, t) + 1.3, sl = u_amp * u_kw * cos(ph), len = sqrt(1.0 + sl * sl);
  vec2 m = (u_n + sl * t) / len, w = X + u_amp * sin(ph) * u_n; // the bent normal; the picture rides the wave with the slats
  float u = (dot(d, u_n) + u_amp * sin(ph)) / u_p + 0.5, f = u - floor(u), hp = 0.5 * len / u_p;
  vec3 c = look(floor(f * 1024.0), w, m);
  if (f < hp || f > 1.0 - hp) c = mix(c, look(f < hp ? 1023.0 : 0.0, w, m), 0.5 - min(f, 1.0 - f) / (len / u_p)); // half a pixel from a seam
  o_col = vec4(clamp(c, 0.0, 255.0) / 255.0, 1.0);
}`;

function blinds(gpu: Gpu, input: EffectInput): Surface {
  const { width: W, height: H } = input.full, { values } = input, a = (num(values, "angle") * Math.PI) / 180, depth = num(values, "depth");
  // each slat squeezes 1 + 8 × Depth slats of picture: softened by about half the squeeze, so fine detail doesn't alias
  const base = depth > 0.1 ? softened(gpu, input, (0.4 * 8 * depth) / 0.82, false) : sample(gpu, input.source, input.size.width, input.size.height);
  const out = gpu.target(input.size.width, input.size.height);
  gpu.draw(BLINDS, out, {
    u_lut: lutUniform(input.tone),
    u_base: base,
    u_full: [W, H],
    u_n: [Math.cos(a), Math.sin(a)],
    u_p: (1.3 * H) / num(values, "ribs"),
    u_amp: 0.035 * H, // the wave's swing and length
    u_kw: (2 * Math.PI) / (0.7 * H),
    u_c: 8 * depth,
    u_z: 0.02 + 0.3 * num(values, "frost"),
    u_split: num(values, "split"),
    u_depth: depth,
    u_hl: num(values, "highlight"),
  });
  gpu.release(base);
  return out;
}

function pane(gpu: Gpu, input: EffectInput, type: string): Surface {
  const { width: W, height: H } = input.full, { values } = input, [scale, bendK, shadeK, lightK] = TYPES[type];
  const a = (num(values, "angle") * Math.PI) / 180, p = (scale * Math.max(W, H)) / num(values, "ribs"), depth = num(values, "depth");
  const frosted = type === "frosted", setFrost = num(values, "frost"), frost = frosted ? 1 : setFrost;
  // Frosted always blurs the picture behind fully, and Frost sets how far: 0.12 to 2.4 grit cells, milky from 0.25 up
  const q = Math.max(2, frosted ? p * (0.12 + 0.8 * setFrost + 2 * Math.max(0, setFrost - 0.15) ** 2) : p * (0.03 + 0.3 * frost));
  const base = behind(gpu, input, frost, q);
  const out = gpu.target(input.size.width, input.size.height);
  gpu.draw(PANE, out, {
    u_lut: lutUniform(input.tone),
    u_base: base,
    u_noise: gpu.noise,
    u_full: [W, H],
    u_type: TYPE_CODES[type],
    u_rot: [Math.cos(a), Math.sin(a)],
    u_p: p,
    u_gw: Math.max(0.025, 1.4 / p), // a grout line of a pixel or two at any size
    u_k: [bendK, shadeK, lightK],
    u_bend: depth * bendK * p * 0.5,
    u_cap: (type === "rain" ? 1.6 : 0.9) * p, // a drop is a strong lens: it shows the picture from past its edge
    u_depth: depth,
    u_hl: num(values, "highlight"),
    u_sp: num(values, "split") * 0.3,
    u_milk: frosted ? 0.32 * smooth(0.25, 1, setFrost) : 0,
  });
  gpu.release(base);
  return out;
}

const glass: Effect = {
  shaders: [FROST, REEDED, PANE, BLINDS],
  render(gpu, input) {
    const type = choice(input.values, "glass");
    if (type === "blinds") return blinds(gpu, input);
    return type in TYPES ? pane(gpu, input, type) : reeded(gpu, input);
  },
};

export default glass;
