import { type Blend, BLENDS, MASK_GRID, type Mask } from "../../design";
import type { Gpu, Surface } from "./gpu";

// The compositor: a layer put over what is under it with one of the 10 blend modes (the W3C compositing formulas,
// as a canvas's globalCompositeOperation draws them), its opacity, and its mask: None, Fade, Spot, Paint (64 × 64
// cells of 16 levels) or Tone, each with Invert. Masks are in frame space, so they stay put at any size.

const COMPOSE = `
uniform sampler2D u_below;
uniform sampler2D u_top;
uniform sampler2D u_ground;
uniform sampler2D u_paint;
uniform int u_blend;
uniform int u_mask;
uniform bool u_invert;
uniform float u_opacity;
uniform vec3 u_fade;
uniform vec4 u_spot;
uniform vec3 u_tone;

float lum3(vec3 c) { return dot(c, vec3(0.3, 0.59, 0.11)); }
vec3 clipColour(vec3 c) {
  float l = lum3(c), n = min(min(c.r, c.g), c.b), x = max(max(c.r, c.g), c.b);
  if (n < 0.0) c = l + (c - l) * l / (l - n);
  if (x > 1.0) c = l + (c - l) * (1.0 - l) / (x - l);
  return c;
}
vec3 setLum(vec3 c, float l) { return clipColour(c + (l - lum3(c))); }
// multiply up to half, screen past it
vec3 hardLight(vec3 b, vec3 s) { return mix(b * 2.0 * s, 1.0 - (1.0 - b) * (2.0 - 2.0 * s), 1.0 - step(s, vec3(0.5))); }
float softLight1(float b, float s) {
  if (s <= 0.5) return b - (1.0 - 2.0 * s) * b * (1.0 - b);
  float d = b <= 0.25 ? ((16.0 * b - 12.0) * b + 4.0) * b : sqrt(b);
  return b + (2.0 * s - 1.0) * (d - b);
}
vec3 blendOf(vec3 b, vec3 s) {
  if (u_blend == 1) return b * s;
  if (u_blend == 2) return b + s - b * s;
  if (u_blend == 3) return hardLight(s, b);
  if (u_blend == 4) return vec3(softLight1(b.r, s.r), softLight1(b.g, s.g), softLight1(b.b, s.b));
  if (u_blend == 5) return min(b, s);
  if (u_blend == 6) return max(b, s);
  if (u_blend == 7) return abs(b - s);
  if (u_blend == 8) return setLum(s, lum3(b));
  if (u_blend == 9) return setLum(b, lum3(s));
  return s;
}
// a smooth (cubic, Mitchell) read of the painted cells, so they blend into soft strokes instead of blocks
float mitchell(float x) {
  x = abs(x);
  if (x < 1.0) return (7.0 * x * x * x - 12.0 * x * x + 16.0 / 3.0) / 6.0;
  if (x < 2.0) return (-7.0 / 3.0 * x * x * x + 12.0 * x * x - 20.0 * x + 32.0 / 3.0) / 6.0;
  return 0.0;
}
float painted(vec2 uv) {
  vec2 q = uv * ${MASK_GRID}.0 - 0.5, fl = floor(q), f = q - fl;
  float acc = 0.0;
  for (int j = -1; j <= 2; j++) for (int i = -1; i <= 2; i++) {
    ivec2 c = clamp(ivec2(fl) + ivec2(i, j), ivec2(0), ivec2(${MASK_GRID - 1}));
    acc += texelFetch(u_paint, c, 0).r * mitchell(float(i) - f.x) * mitchell(float(j) - f.y);
  }
  return clamp(acc, 0.0, 1.0);
}
float maskAt(vec2 p) {
  vec2 S = u_size;
  if (u_mask == 1) { // fade: shown before 'at' along the angle (0 to the right, 90 down), gone after it
    vec2 d = vec2(cos(u_fade.x), sin(u_fade.x));
    float half_ = (abs(d.x) * S.x + abs(d.y) * S.y) / 2.0;
    float t = dot(p - (S / 2.0 - d * half_), d) / (2.0 * half_);
    float s = max(0.001, u_fade.z) / 2.0, s0 = clamp(u_fade.y - s, 0.0, 1.0), s1 = clamp(u_fade.y + s, 0.0, 1.0);
    return s1 <= s0 ? (t < s0 ? 1.0 : 0.0) : 1.0 - clamp((t - s0) / (s1 - s0), 0.0, 1.0);
  }
  if (u_mask == 2) { // spot: r is a share of half the frame's diagonal
    float R = u_spot.z * length(S) / 2.0, r0 = R * (1.0 - u_spot.w) * 0.999;
    float d = distance(p, u_spot.xy * S);
    return R <= r0 ? (d <= R ? 1.0 : 0.0) : 1.0 - clamp((d - r0) / (R - r0), 0.0, 1.0);
  }
  if (u_mask == 3) return painted(p / S);
  if (u_mask == 4) { // tone: shown in one band of the picture's light; soft widens the edge
    float v = dot(texelFetch(u_ground, ivec2(p), 0).rgb, LUMA), w = u_tone.y, e = 0.004 + u_tone.z * 0.2;
    if (u_tone.x < 0.5) return 1.0 - smooth01(w - e, w + e, v);
    if (u_tone.x > 1.5) return smooth01(1.0 - w - e, 1.0 - w + e, v);
    return 1.0 - smooth01(w / 2.0 - e, w / 2.0 + e, abs(v - 0.5));
  }
  return 1.0;
}
void main() {
  ivec2 p = ivec2(gl_FragCoord.xy);
  vec4 b = texelFetch(u_below, p, 0), s = texelFetch(u_top, p, 0);
  float m = maskAt(gl_FragCoord.xy);
  if (u_invert) m = 1.0 - m;
  o_col = vec4(mix(b.rgb, blendOf(b.rgb, s.rgb), m * u_opacity * s.a), 1.0);
}`;

const MASK_CODES = { none: 0, fade: 1, spot: 2, paint: 3, tone: 4 } as const;
const BANDS = { shadows: 0, mids: 1, highlights: 2 } as const;

/** A painted mask's 64 × 64 levels as bytes (level × 17), for its texture. */
export function paintBytes(paint: string): Uint8Array {
  const out = new Uint8Array(MASK_GRID * MASK_GRID);
  for (let i = 0; i < out.length; i++) out[i] = (parseInt(paint[i] ?? "0", 16) || 0) * 17;
  return out;
}

export type Placement = { readonly blend: Blend; readonly opacity: number; readonly mask: Mask };

/**
 * A layer over what is under it: a new surface. `ground` is the framed picture, which a Tone mask reads, at the
 * same size as the others.
 */
export function compose(gpu: Gpu, below: Surface, top: Surface, ground: Surface, placement: Placement): Surface {
  const { mask } = placement, out = gpu.target(below.width, below.height, "rgba8");
  const paint = mask.kind === "paint" ? gpu.upload(MASK_GRID, MASK_GRID, "r8", paintBytes(mask.paint)) : null;
  gpu.draw(COMPOSE, out, {
    u_below: below,
    u_top: top,
    u_ground: ground,
    u_paint: paint ?? ground,
    u_blend: Math.max(0, BLENDS.findIndex((b) => b.id === placement.blend)),
    u_mask: MASK_CODES[mask.kind] ?? 0,
    u_invert: mask.invert,
    u_opacity: Math.min(1, Math.max(0, placement.opacity)),
    u_fade: [(mask.fade.angle * Math.PI) / 180, mask.fade.at, mask.fade.soft],
    u_spot: [mask.spot.x, mask.spot.y, mask.spot.r, mask.spot.soft],
    u_tone: [BANDS[mask.tone.band] ?? 0, mask.tone.w, mask.tone.soft],
  });
  gpu.release(paint);
  return out;
}

/** How a placement changes the picture, for cache keys: a mask's other kinds' settings don't count. */
export function placementKey(p: Placement): string {
  const m = p.mask, kind = m.kind === "fade" ? m.fade : m.kind === "spot" ? m.spot : m.kind === "paint" ? m.paint : m.kind === "tone" ? m.tone : null;
  return JSON.stringify([p.blend, p.opacity, m.kind, m.invert, kind]); // an inverted None hides the layer
}

export const SHADERS = [COMPOSE];
