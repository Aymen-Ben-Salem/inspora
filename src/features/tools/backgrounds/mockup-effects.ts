// Stand-in effects for the ticket 01 mockup, so the effect picker and stage can show all 29. Our own GLSL
// from general techniques (refraction through simple glass shapes, sampled blur, luminance contours,
// ordered dither, print screens, bitmap glyphs). Each is a rough sketch of the idea, not the real effect:
// ticket 04 checks every real effect's origin and builds it as its own module.
import { EFFECTS } from "./mockup-data";
import type { StackedEffect } from "./mockup-state";

/** One #define per effect, in catalogue order, so the shader and `effectUniforms` agree on indices. */
export const EFFECT_DEFINES = [
  `#define NFX ${EFFECTS.length}`,
  ...EFFECTS.map((effect, i) => `#define FX_${effect.id.toUpperCase()} ${i}`),
].join("\n");

/**
 * `on(i)` for the effects pass, fixed when it compiles, so the GPU compiler only sees the code of effects
 * that are on. One program per set: with all 29 in one program, Windows' D3D compiler took minutes and froze
 * the browser. Sorted, so the same set gives the same program.
 */
export function effectSwitches(effects: StackedEffect[]): string {
  const on = [...new Set(effects.map((stacked) => EFFECTS.findIndex((effect) => effect.id === stacked.id)))]
    .filter((i) => i >= 0)
    .sort((a, b) => a - b);
  return on.length ? `#define on(i) (${on.map((i) => `(i) == ${i}`).join(" || ")})` : "#define on(i) false";
}

/** Per effect: on, its two settings, and its modes packed as first + 8 × second. */
export function effectUniforms(effects: StackedEffect[]): Float32Array {
  const out = new Float32Array(EFFECTS.length * 4);
  for (const stacked of effects) {
    const i = EFFECTS.findIndex((effect) => effect.id === stacked.id);
    if (i >= 0) out.set([1, stacked.a, stacked.b, (stacked.modes[0] ?? 0) + 8 * (stacked.modes[1] ?? 0)], i * 4);
  }
  return out;
}

// 5 × 5 glyphs, rows top to bottom; bit (row * 5 + column) is set where the glyph is inked.
const glyph = (rows: string) =>
  rows.split("/").reduce((bits, row, y) => [...row].reduce((b, c, x) => (c === "1" ? b | (1 << (y * 5 + x)) : b), bits), 0);
const RAMP = [
  "00000/00000/00000/00000/00000", "00000/00000/00000/00000/00100", "00000/00100/00000/00100/00000",
  "00000/00000/01110/00000/00000", "00000/01110/00000/01110/00000", "00000/00100/01110/00100/00000",
  "10101/01110/11111/01110/10101", "01010/11111/01010/11111/01010", "11001/11010/00100/01011/10011",
  "01110/10001/10111/10110/01111",
].map(glyph);
const BINARY = ["01110/10011/10101/11001/01110", "00100/01100/00100/00100/01110"].map(glyph);

/**
 * Needs `on(i)` from effectSwitches and the helpers above it: scene (reads the scene pass), ramp, luma, hash,
 * noise, fbm, roundedBox, bayer, dots.
 */
export const EFFECT_GLSL = `
uniform vec4 uFx[NFX];
const int RAMP[10] = int[10](${RAMP.join(", ")});
const int BINARY[2] = int[2](${BINARY.join(", ")});

float fa(int i) { return uFx[i].y; }
float fb(int i) { return uFx[i].z; }
int m0(int i) { return int(mod(uFx[i].w, 8.0)); }
int m1(int i) { return int(floor(uFx[i].w / 8.0)); }
vec3 lin(vec3 c) { return pow(c, vec3(2.2)); }
float tone(vec3 c) { return clamp(pow(luma(c), 1.0 / 2.2), 0.0, 1.0); }

float torchLit(vec2 q) {
  vec2 c = vec2(sin(uTime * 0.37) * 0.55, cos(uTime * 0.29) * 0.3) * fb(FX_TORCH);
  float r = mix(0.16, 0.45, fa(FX_TORCH));
  float d = m1(FX_TORCH) == 0 ? length(q - c) - r : roundedBox(q - c, vec2(r * 1.9, r * 0.32), r * 0.3);
  return smoothstep(0.02, -0.02, d);
}

// Glass and lens effects bend where the scene is read (o, in units of the shorter side), soften it (blur and
// smear, in pixels) and add light on top.
struct Read { vec2 o; float blur; vec2 smear; vec3 light; float invert; };

Read bend(vec2 f) {
  float S = min(uRes.x, uRes.y), T = uTime;
  vec2 q = (f - 0.5 * uRes) / S;
  Read R = Read(vec2(0.0), 0.0, vec2(0.0), vec3(0.0), 0.0);
  if (on(FX_DROSTE)) {
    vec2 halfSize = 0.5 * uRes / S;
    float k = mix(1.7, 3.2, fa(FX_DROSTE));
    float rr = max(max(abs(q.x) / halfSize.x, abs(q.y) / halfSize.y), 1e-4);
    float lr = log(rr) / log(k) + fract(T * 0.03);
    float inner = pow(k, fract(lr) - 1.0);
    float tw = fb(FX_DROSTE) * (lr - fract(lr)) * 0.8;
    vec2 q2 = mat2(cos(tw), sin(tw), -sin(tw), cos(tw)) * q * (inner / rr);
    R.o += q2 - q;
    if (m0(FX_DROSTE) == 1) R.light += vec3(smoothstep(0.975, 0.995, inner) * 0.5);
  }
  if (on(FX_REEDS)) {
    int shape = m0(FX_REEDS);
    float w = mix(0.025, 0.11, fa(FX_REEDS));
    float t = shape == 0 ? q.x : shape == 1 ? q.y : length(q);
    float l = fract(t / w) - 0.5;
    vec2 dir = shape == 0 ? vec2(1.0, 0.0) : shape == 1 ? vec2(0.0, 1.0) : normalize(q + 1e-4);
    R.o += dir * l * w * (0.8 + 2.4 * fb(FX_REEDS));
    R.light += vec3(l * 0.1 - smoothstep(0.4, 0.5, abs(l)) * 0.06);
  }
  if (on(FX_RIPPLE)) {
    float r = length(q), k = mix(70.0, 18.0, fa(FX_RIPPLE));
    R.o += q / max(r, 1e-3) * sin(r * k - T * 2.0) * fb(FX_RIPPLE) * 0.02;
    R.light += vec3(cos(r * k - T * 2.0) * fb(FX_RIPPLE) * 0.05);
  }
  if (on(FX_CARD)) {
    int shape = m0(FX_CARD);
    float s = mix(0.22, 0.48, fa(FX_CARD)), px = 1.5 / S;
    float d = shape == 0 ? roundedBox(q, vec2(s * 1.45, s), 0.05) : shape == 1 ? roundedBox(q, vec2(s * 1.6, s * 0.5), s * 0.5) : length(q) - s;
    float inside = smoothstep(px, -px, d);
    R.blur += inside * fb(FX_CARD) * 0.05 * S;
    R.o -= normalize(q + 1e-4) * inside * smoothstep(-0.06, 0.0, d) * 0.03;
    R.light += vec3(inside * 0.05 + smoothstep(2.0 * px, 0.0, abs(d)) * (0.25 + 0.25 * dot(normalize(q + 1e-4), vec2(-0.6, 0.8))));
  }
  if (on(FX_DROPS)) {
    int shape = m0(FX_DROPS);
    float cell = mix(0.06, 0.2, fa(FX_DROPS)) * (shape == 2 ? 0.55 : 1.0);
    vec2 g = q / cell, id = floor(g), lp = fract(g) - 0.5;
    vec2 c = (vec2(hash(id), hash(id + 7.1)) - 0.5) * 0.3;
    float rad = mix(0.12, 0.32, hash(id + 3.3));
    vec2 d = (lp - c) * (shape == 1 ? vec2(0.8, 1.3) : vec2(1.0));
    float dist = length(d) / rad;
    float drop = smoothstep(1.0, 0.9, dist) * step(shape == 2 ? 0.0 : 0.25, hash(id + 1.9));
    R.o -= d * cell * 1.6 * drop;
    float rim = smoothstep(0.6, 1.0, dist) * drop;
    R.light += drop * (vec3(smoothstep(0.45, 0.0, length(d / rad - vec2(-0.35, 0.4))) * 0.45) - rim * 0.12);
    R.light += rim * (0.5 + 0.5 * cos(6.2831 * (dist * 2.0 + vec3(0.0, 0.33, 0.67)))) * fb(FX_DROPS) * 0.3;
    if (m1(FX_DROPS) == 1) R.blur += (1.0 - drop) * 0.025 * S;
  }
  if (on(FX_RAIN)) {
    int weather = m0(FX_RAIN);
    float clear = 0.0;
    if (weather < 2) {
      float cell = mix(0.16, 0.07, fa(FX_RAIN)) * (weather == 1 ? 0.6 : 1.0);
      vec2 g = q / vec2(cell, cell * 2.0), id = floor(g), lp = fract(g) - 0.5;
      float h = hash(id), x = (h - 0.5) * 0.6;
      float y = 0.35 - fract(h * 3.0 + T * (0.1 + 0.2 * hash(id + 2.0))) * 0.7;
      vec2 d = (lp - vec2(x, y)) * vec2(1.0, 2.0);
      float drop = smoothstep(0.17, 0.11, length(d));
      float trail = smoothstep(0.05, 0.0, abs(lp.x - x)) * step(y, lp.y) * (1.0 - (lp.y - y) / 0.9);
      clear = max(drop, trail * 0.8);
      R.o -= d * cell * 0.8 * drop;
      R.light += vec3(drop * smoothstep(0.08, 0.0, length(d - vec2(-0.05, 0.06))) * 0.4);
    } else {
      clear = smoothstep(0.42, 0.62, fbm(q * 3.0 + T * 0.04));
    }
    R.blur += fb(FX_RAIN) * 0.035 * S * (1.0 - clear);
    R.light += vec3(fb(FX_RAIN) * 0.07 * (1.0 - clear));
  }
  if (on(FX_BLOCKS)) {
    float cell = mix(0.08, 0.28, fa(FX_BLOCKS));
    vec2 g = q / cell, lp = fract(g) - 0.5;
    vec2 wave = vec2(sin(g.y * 3.0 + T * 0.5), cos(g.x * 3.0 - T * 0.4)) * 0.15 * fb(FX_BLOCKS);
    if (m0(FX_BLOCKS) == 1) wave += (vec2(noise(g * 6.0), noise(g * 6.0 + 4.0)) - 0.5) * 0.3;
    R.o += (-lp * (1.0 - 4.0 * lp * lp) * 0.9 + wave) * cell;
    float edge = max(abs(lp.x), abs(lp.y));
    R.light += vec3(smoothstep(0.38, 0.47, edge) * 0.06 - smoothstep(0.46, 0.5, edge) * 0.14);
  }
  if (on(FX_SHATTER)) {
    vec2 g = q * mix(3.0, 10.0, fa(FX_SHATTER));
    if (m0(FX_SHATTER) == 0) g *= 1.0 + 1.2 / (length(q) + 0.25);
    vec2 id = floor(g), fr = fract(g), best = id;
    float d1 = 8.0, d2 = 8.0;
    for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) {
      vec2 nb = vec2(float(x), float(y));
      float d = length(nb + vec2(hash(id + nb), hash(id + nb + 5.3)) - fr);
      if (d < d1) { d2 = d1; d1 = d; best = id + nb; } else if (d < d2) d2 = d;
    }
    R.o += (vec2(hash(best + 1.7), hash(best + 9.2)) - 0.5) * fb(FX_SHATTER) * 0.06;
    R.light += vec3(smoothstep(0.06, 0.0, d2 - d1) * 0.55 - (hash(best + 4.0) - 0.5) * 0.08);
  }
  if (on(FX_SMEAR)) {
    int path = m0(FX_SMEAR);
    float a = path == 0 ? fb(FX_SMEAR) * 3.14159 : fbm(q * 1.5 + T * 0.03) * 9.4;
    vec2 dir = path == 2 ? normalize(q + 1e-4) : vec2(cos(a), sin(a));
    R.smear += dir * fa(FX_SMEAR) * 0.16 * S;
  }
  if (on(FX_LENTICULAR)) {
    float s = fract(q.x * mix(14.0, 70.0, fa(FX_LENTICULAR)));
    if (s < 0.5 + 0.5 * sin(T * 0.5 + q.x * 1.2)) {
      int view = m0(FX_LENTICULAR);
      if (view == 0) R.o += vec2(-q.y, q.x) - q;
      else if (view == 1) R.o.x -= 2.0 * q.x;
      else R.invert = 1.0;
    }
    R.light += vec3(pow(sin(s * 3.14159), 12.0) * fb(FX_LENTICULAR) * 0.25);
  }
  if (on(FX_TORCH) && m0(FX_TORCH) == 3) R.blur += (1.0 - torchLit(q)) * 0.035 * S;
  return R;
}

/** The bent scene at f, without blur or light: for effects that look around them. */
vec3 readAt(vec2 f) { return scene(f + bend(f).o * min(uRes.x, uRes.y)); }

vec2 pixelate(vec2 f) {
  if (!on(FX_PIXEL)) return f;
  float ps = mix(4.0, 28.0, fa(FX_PIXEL)) * uDpr;
  return (floor(f / ps) + 0.5) * ps;
}

vec3 readScene(vec2 frag) {
  float S = min(uRes.x, uRes.y);
  Read R = bend(frag);
  vec2 at = frag + R.o * S;
  vec3 col;
  if (on(FX_CARD) || on(FX_RAIN) || on(FX_SMEAR) || (on(FX_DROPS) && m1(FX_DROPS) == 1) || (on(FX_TORCH) && m0(FX_TORCH) == 3)) {
    col = vec3(0.0);
    float spin = hash(gl_FragCoord.xy) * 6.2831;
    for (int i = 0; i < 6; i++) {
      float t = (float(i) + 0.5) / 6.0, a = float(i) * 2.39996 + spin;
      col += scene(at + vec2(cos(a), sin(a)) * sqrt(t) * R.blur + R.smear * (t - 0.5));
    }
    col /= 6.0;
  } else {
    col = scene(at);
  }
  if (on(FX_PRISM)) {
    vec2 off = (frag - 0.5 * uRes) * fa(FX_PRISM) * 0.06;
    col = vec3(scene(at + off).r, col.g, scene(at - off).b);
  }
  if (R.invert > 0.5) col = vec3(1.0) - col;
  return max(col + R.light, 0.0);
}

float band(float h) { float k = pow(h, 1.0 / 2.2) * 6.0; return (floor(k) + smoothstep(0.35, 0.65, fract(k))) / 6.0; }

float glyphBit(int bits, vec2 local) {
  vec2 g = floor(local * 7.0) - 1.0;
  if (g.x < 0.0 || g.y < 0.0 || g.x > 4.0 || g.y > 4.0) return 0.0;
  return float((bits >> ((4 - int(g.y)) * 5 + int(g.x))) & 1);
}

// Light, material, print and screen effects work on the colour read at this pixel.
vec3 finish(vec3 col) {
  vec2 px = gl_FragCoord.xy;
  float S = min(uRes.x, uRes.y), T = uTime;
  vec2 q = (px - 0.5 * uRes) / S;
  vec2 v = (px / uRes - 0.5) * 2.0;
  if (on(FX_BLOOM)) col += col * smoothstep(0.3, 1.0, luma(col)) * fa(FX_BLOOM) * 1.2;
  if (on(FX_HALATION)) {
    col += vec3(1.0, 0.25, 0.08) * smoothstep(0.2, 0.9, luma(col)) * fa(FX_HALATION) * 0.9;
    float p = fb(FX_HALATION);
    col *= mix(vec3(1.0), vec3(1.06, 1.0, 0.86), p) * (1.0 + p * 0.05 * sin(T * 37.0));
    col *= 1.0 - p * 0.6 * smoothstep(0.5, 1.5, length(v));
  }
  if (on(FX_SHADE)) {
    int kind = m0(FX_SHADE);
    float soft = mix(0.01, 0.12, fb(FX_SHADE)), lit;
    if (kind == 0) {
      lit = smoothstep(0.5 - soft, 0.5 + soft, fbm(q * 2.2 + vec2(0.05 * sin(T * 0.4), 0.03 * cos(T * 0.33))));
    } else if (kind == 1) {
      float s = fract((q.y + q.x * 0.45) * 7.0 + 0.02 * sin(T * 0.3));
      lit = smoothstep(0.3 - soft, 0.3 + soft, s) * (1.0 - smoothstep(0.85 - soft, 0.85 + soft, s));
    } else {
      vec2 w = abs(vec2(q.x + q.y * 0.35 - 0.1, q.y) * 1.4);
      lit = (1.0 - smoothstep(0.62 - soft, 0.62 + soft, max(w.x, w.y))) * smoothstep(0.02, 0.03 + soft, min(w.x, w.y));
    }
    col *= mix(vec3(1.0 - fa(FX_SHADE) * 0.75) * vec3(0.9, 0.94, 1.0), vec3(1.05, 1.02, 0.96), lit);
  }
  if (on(FX_MOTES)) {
    bool embers = m0(FX_MOTES) == 1;
    col *= mix(0.35, 1.0, fb(FX_MOTES));
    float cell = mix(0.05, 0.12, fa(FX_MOTES));
    for (int k = 0; k < 2; k++) {
      float fk = float(k), sc = cell * (1.0 + fk * 0.6);
      vec2 g = (q + vec2(T * 0.01 * (fk + 1.0), embers ? -T * 0.05 * (fk + 1.0) : T * 0.006)) / sc;
      vec2 id = floor(g), lp = fract(g) - 0.5;
      float h = hash(id + fk * 13.0);
      vec2 c = (vec2(hash(id + 1.3 + fk), hash(id + 2.9 + fk)) - 0.5) * 0.6 + 0.08 * vec2(sin(T * 0.7 + h * 6.28), cos(T * 0.5 + h * 6.28));
      float glow = smoothstep(0.05 + 0.1 * h, 0.0, length(lp - c)) * step(0.45, h) * (0.6 + 0.4 * sin(T * 2.0 + h * 40.0));
      col += glow * 0.8 * (embers ? vec3(1.0, 0.42, 0.1) : vec3(1.0, 0.96, 0.88));
    }
  }
  if (on(FX_TORCH)) {
    float lit = torchLit(q), l = tone(col);
    int outside = m0(FX_TORCH);
    vec3 o = outside == 0 ? vec3(step(bayer(floor(px / (2.0 * uDpr))), l * 0.8)) * 0.4
      : outside == 1 ? col * 0.05
      : outside == 2 ? mix(uCols[0], uCols[uN - 1], l) * 0.7
      : mix(col, vec3(luma(col)), 0.5) * 0.7 + 0.12;
    col = mix(o, col * 1.1, lit);
  }
  if (on(FX_MERCURY)) {
    float d = 3.0 * uDpr, h = luma(readAt(px));
    vec2 g = vec2(luma(readAt(px + vec2(d, 0.0))) - h, luma(readAt(px + vec2(0.0, d))) - h) / d * S * mix(1.5, 8.0, fa(FX_MERCURY));
    vec3 n = normalize(vec3(-g, 1.0));
    float env = 0.5 + 0.5 * sin(n.x * 4.0 + n.y * 2.5 + pow(h, 0.45) * 9.0);
    int metal = m0(FX_MERCURY);
    vec3 m = metal == 0 ? ramp(env) : metal == 1 ? mix(vec3(0.02, 0.022, 0.026), vec3(0.9, 0.92, 0.95), env) : mix(vec3(0.06, 0.03, 0.005), vec3(1.0, 0.72, 0.32), env);
    float spec = pow(max(dot(reflect(vec3(0.0, 0.0, -1.0), n), normalize(vec3(-0.4, 0.5, 0.75))), 0.0), 24.0);
    col = mix(m + spec * 0.8, col, fb(FX_MERCURY));
  }
  if (on(FX_SOAP)) {
    float t = fbm(q * mix(1.0, 5.0, fa(FX_SOAP)) + vec2(T * 0.05, -T * 0.03)) * 2.0 + luma(col);
    vec3 film = lin(0.5 + 0.5 * cos(6.2831 * (t * 1.5 + vec3(0.0, 0.33, 0.67))));
    float k = fb(FX_SOAP);
    int kind = m0(FX_SOAP);
    col = kind == 0 ? col + film * k * 0.35 : kind == 1 ? mix(col * 0.25, film * 0.8, k * 0.7) : mix(col, mix(vec3(0.85), film, 0.35), k * 0.6);
  }
  if (on(FX_RELIEF)) {
    float d = mix(2.0, 10.0, fb(FX_RELIEF)) * uDpr, h = band(luma(readAt(px)));
    vec2 g = vec2(band(luma(readAt(px + vec2(d, 0.0)))) - h, band(luma(readAt(px + vec2(0.0, d)))) - h) / d * S * mix(0.02, 0.12, fa(FX_RELIEF));
    float lit = clamp(dot(normalize(vec3(-g, 1.0)), normalize(vec3(-0.5, 0.5, 0.7))) / 0.7, 0.0, 1.6);
    int press = m0(FX_RELIEF);
    vec3 base = press == 0 ? lin(vec3(0.93, 0.92, 0.89)) : press == 1 ? col : mix(vec3(0.25, 0.16, 0.05), vec3(1.0, 0.8, 0.45), clamp(lit - 0.4, 0.0, 1.0));
    col = base * lit;
  }
  if (on(FX_ENGRAVE)) {
    int field = m0(FX_ENGRAVE), ink = m1(FX_ENGRAVE);
    float l = tone(col);
    float u = field == 0 ? q.x * 0.5 + q.y + 0.01 * sin(q.x * 30.0) : field == 1 ? q.y + 0.04 * sin(q.x * 9.0) : length(q);
    u = u * S / (mix(12.0, 5.0, fa(FX_ENGRAVE)) * uDpr) + (l - 0.5) * fb(FX_ENGRAVE) * 3.0;
    float w = fwidth(u), thick = (1.0 - l) * 0.45;
    float line = smoothstep(thick + w, thick - w, abs(fract(u) - 0.5));
    vec3 inkCol = ink == 0 ? lin(vec3(0.08, 0.2, 0.15)) : luma(uCols[0]) < luma(uCols[uN - 1]) ? uCols[0] : uCols[uN - 1];
    col = ink == 2 ? mix(col * 1.1 + 0.03, vec3(0.005), line) : mix(lin(vec3(0.95, 0.93, 0.87)), inkCol * 0.6, line);
  }
  if (on(FX_ISOLINES)) {
    float g = tone(col) * mix(6.0, 30.0, fa(FX_ISOLINES));
    float line = 1.0 - min(abs(fract(g - 0.5) - 0.5) / max(fwidth(g), 1e-4), 1.0);
    float dim = fb(FX_ISOLINES);
    int ink = m0(FX_ISOLINES);
    col = ink == 0 ? mix(col * (1.0 - dim * 0.7), ramp(1.0) * 1.2 + 0.1, line)
      : ink == 1 ? mix(mix(lin(vec3(0.95, 0.93, 0.88)), col, 1.0 - dim), vec3(0.02), line * 0.9)
      : mix(vec3(0.004, 0.008, 0.016) + col * (1.0 - dim) * 0.2, vec3(0.25, 0.75, 1.0), line);
  }
  if (on(FX_MISPRINT)) {
    int inks = m0(FX_MISPRINT);
    vec2 shift = vec2(0.6, -0.4) * fb(FX_MISPRINT) * 0.03 * S;
    float cA = 1.0 - tone(col), cB = 1.0 - tone(readAt(px + shift));
    vec3 inkA = inks == 0 ? lin(vec3(1.0, 0.28, 0.55)) : inks == 1 ? uCols[1] : vec3(0.02);
    vec3 inkB = inks == 0 ? lin(vec3(0.1, 0.35, 1.0)) : inks == 1 ? uCols[max(uN - 2, 1)] : vec3(0.02);
    float cell = mix(2.0, 8.0, fa(FX_MISPRINT)) * uDpr, sA, sB;
    if (m1(FX_MISPRINT) == 0) {
      sA = step(hash(floor(px / cell)), cA * 0.9);
      sB = step(hash(floor(px / cell) + 17.0), cB * 0.9);
    } else {
      sA = dots(px, cell * 2.0, 0.3, cA);
      sB = dots(px + shift, cell * 2.0, 1.1, cB);
    }
    if (inks == 2) { sA *= 0.6; sB *= 0.6; }
    col = lin(vec3(0.97, 0.95, 0.9)) * mix(vec3(1.0), inkA, sA * 0.9) * mix(vec3(1.0), inkB, sB * 0.85);
  }
  if (on(FX_HALFTONE)) {
    float cell = mix(5.0, 18.0, fa(FX_HALFTONE)) * uDpr;
    vec3 s = clamp(pow(col, vec3(1.0 / 2.2)), 0.0, 1.0);
    int ink = m0(FX_HALFTONE);
    if (ink == 0) {
      vec3 dot3 = vec3(dots(px, cell, 0.26, 1.0 - s.r), dots(px, cell, 1.31, 1.0 - s.g), dots(px, cell, 0.0, 1.0 - s.b));
      col = lin(vec3(1.0) - dot3 * 0.92) * lin(vec3(0.98, 0.97, 0.94));
    } else if (ink == 1) {
      col = mix(vec3(0.94, 0.93, 0.9), vec3(0.01), dots(px, cell, 0.785, 1.0 - luma(s)));
    } else {
      col = mix(vec3(0.94, 0.93, 0.9), col, dots(px, cell, 0.785, 0.25 + 0.75 * (1.0 - luma(s))));
    }
  }
  if (on(FX_DITHER)) {
    float cell = mix(1.0, 5.0, fa(FX_DITHER)) * uDpr;
    float b = bayer(floor(px / cell)), l = tone(col);
    int kind = m0(FX_DITHER);
    col = kind == 0 ? lin(floor(pow(col, vec3(1.0 / 2.2)) * 3.0 + b) / 3.0) : kind == 1 ? mix(uCols[0], uCols[uN - 1], step(b, l)) : vec3(step(b, l));
  }
  if (on(FX_ASCII)) {
    int set = m0(FX_ASCII), ink = m1(FX_ASCII);
    float c = mix(7.0, 18.0, fa(FX_ASCII)) * uDpr * (set == 1 ? 0.7 : 1.0);
    vec2 size = set == 3 ? vec2(c * 0.55, c) : vec2(c);
    vec2 id = floor(px / size), local = fract(px / size);
    vec3 cellCol = readAt((id + 0.5) * size);
    float l = clamp((tone(cellCol) - 0.5) * (1.0 + 2.0 * fb(FX_ASCII)) + 0.5, 0.0, 1.0);
    if (ink == 2) l = 1.0 - l;
    float mark = 0.0;
    if (set < 2) {
      mark = glyphBit(RAMP[max(int(min(l * 10.0, 9.0)), set)], local);
    } else if (set == 2) {
      vec2 g = floor(local * 7.0) - 1.0;
      ivec2 gi = ivec2(g);
      int lv = int(l * 4.99);
      bool inside = g.x >= 0.0 && g.y >= 0.0 && g.x <= 4.0 && g.y <= 4.0;
      bool inked = lv == 4 || (lv == 3 && !((gi.x & 1) == 1 && (gi.y & 1) == 1)) || (lv == 2 && ((gi.x + gi.y) & 1) == 0) || (lv == 1 && (gi.x & 1) == 0 && (gi.y & 1) == 0);
      mark = inside && inked ? 1.0 : 0.0;
    } else if (set == 3) {
      vec2 d = local * vec2(2.0, 4.0), di = floor(d);
      int order[8] = int[8](6, 1, 4, 3, 0, 7, 2, 5);
      mark = order[int(di.y) * 2 + int(di.x)] < int(l * 8.99) ? smoothstep(0.34, 0.24, length(fract(d) - 0.5)) : 0.0;
    } else {
      mark = l < 0.12 ? 0.0 : glyphBit(BINARY[l > 0.5 ? 1 : 0], local);
    }
    vec3 bg = ink == 0 ? vec3(0.004) : ink == 1 ? uCols[0] * 0.25 : lin(vec3(0.95, 0.93, 0.88));
    vec3 fg = ink == 0 ? cellCol * 1.3 + 0.02 : ink == 1 ? ramp(l) : vec3(0.01);
    col = mix(bg, fg, mark);
  }
  if (on(FX_SCAN)) {
    float sweep = m0(FX_SCAN) == 0 ? fract(px.y / uRes.y - 1.0 + fract(T * 0.12)) : fract(atan(q.y, q.x) / 6.2831 + 0.5 - T * 0.12);
    float trail = exp(-sweep * mix(30.0, 3.0, fb(FX_SCAN)));
    float cell = mix(16.0, 5.0, fa(FX_SCAN)) * uDpr;
    float dotMask = smoothstep(0.3, 0.14, length(fract(px / cell) - 0.5));
    col = col * 0.1 + col * dotMask * (0.25 + 1.6 * trail) + col * trail * 0.3 + vec3(smoothstep(0.006, 0.0, sweep) * 0.6);
  }
  if (on(FX_PIXEL) && fb(FX_PIXEL) > 0.0) {
    float ps = mix(4.0, 28.0, fa(FX_PIXEL)) * uDpr;
    col *= mix(1.0, smoothstep(0.5, 0.42, length(fract(px / ps) - 0.5)), fb(FX_PIXEL));
  }
  if (on(FX_VIGNETTE)) col *= 1.0 - fa(FX_VIGNETTE) * smoothstep(0.35, 1.5, length(v));
  return col;
}

vec3 grain(vec3 srgb) {
  if (!on(FX_GRAIN)) return srgb;
  vec2 g = floor(gl_FragCoord.xy / (uDpr * mix(1.0, 3.0, fb(FX_GRAIN)))) + fract(uTime * 7.0);
  vec3 n = m0(FX_GRAIN) == 1 ? vec3(hash(g), hash(g + 3.1), hash(g + 7.7)) : vec3(hash(g));
  return srgb + (n - 0.5) * fa(FX_GRAIN) * 0.28;
}
`;
