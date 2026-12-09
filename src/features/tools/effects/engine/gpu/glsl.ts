// GLSL every program starts with. Pictures are stored top row first and every pass writes row y of its target at
// gl_FragCoord.y = y + 0.5, so in every shader y runs down, as on a canvas; only the last pass to the screen flips.

export const VERTEX = `#version 300 es
void main() {
  vec2 p = vec2(float((gl_VertexID << 1) & 2), float(gl_VertexID & 2));
  gl_Position = vec4(p * 2.0 - 1.0, 0.0, 1.0);
}`;

/** The start of every fragment shader: precision, the target's size, the output and the shared helpers. */
export const HEAD = `#version 300 es
precision highp float;
precision highp int;
precision highp sampler2D;
uniform vec2 u_size;
out vec4 o_col;
const vec3 LUMA = vec3(0.2126, 0.7152, 0.0722);
float smooth01(float a, float b, float v) { float t = clamp((v - a) / (b - a), 0.0, 1.0); return t * t * (3.0 - 2.0 * t); }
// Where a disc of radius r puts its soft edge, clamp(edge - distance + 0.5), both measured in the edge's width, to ink
// the disc's true area, pi r^2: an edge centred on the radius inks pi/12 of a unit more, which darkens dots a pixel or
// two wide.
float discEdge(float r) { float r2 = r * r; return r2 > 1.0 / 3.0 ? sqrt(r2 - 1.0 / 12.0) : pow(3.0 * r2, 1.0 / 3.0) - 0.5; }
// engine/random.ts ghash, in 32-bit unsigned integers
float ghash(int i, int j, int k) {
  uint h = uint(i) * 374761393u + uint(j) * 668265263u + uint(k) * 2147483647u;
  h = (h ^ (h >> 13u)) * 1274126177u;
  return float(h ^ (h >> 16u)) / 4294967296.0;
}
// A texture read between its texels, edges clamped: p in texels, a texel's centre at i + 0.5. Exact on float textures,
// which Safari can't filter.
vec4 bilin(sampler2D t, vec2 p) {
  ivec2 s = textureSize(t, 0);
  vec2 q = clamp(p - 0.5, vec2(0.0), vec2(s - 1));
  ivec2 a = ivec2(floor(q));
  vec2 f = q - vec2(a);
  ivec2 b = min(a + 1, s - 1);
  vec4 r0 = mix(texelFetch(t, a, 0), texelFetch(t, ivec2(b.x, a.y), 0), f.x);
  vec4 r1 = mix(texelFetch(t, ivec2(a.x, b.y), 0), texelFetch(t, b, 0), f.x);
  return mix(r0, r1, f.y);
}
// engine/random.ts valueNoise: the 128 x 128 lattice read with a smoothstep between cells
float vnoise(sampler2D lattice, vec2 p) {
  vec2 fl = floor(p), f = p - fl;
  ivec2 i = ivec2(fl);
  int x0 = i.x & 127, x1 = (i.x + 1) & 127, y0 = i.y & 127, y1 = (i.y + 1) & 127;
  float a = texelFetch(lattice, ivec2(x0, y0), 0).r, b = texelFetch(lattice, ivec2(x1, y0), 0).r;
  float c = texelFetch(lattice, ivec2(x0, y1), 0).r, d = texelFetch(lattice, ivec2(x1, y1), 0).r;
  vec2 s = f * f * (3.0 - 2.0 * f);
  return a + (b - a) * s.x + (c - a) * s.y + (a - b - c + d) * s.x * s.y;
}
// Soft light of s over b, one channel in 0..1, as the W3C compositing spec defines it (the Soft light blend, Grain)
float softLight(float b, float s) {
  if (s <= 0.5) return b - (1.0 - 2.0 * s) * b * (1.0 - b);
  float d = b <= 0.25 ? ((16.0 * b - 12.0) * b + 4.0) * b : sqrt(b);
  return b + (2.0 * s - 1.0) * (d - b);
}
`;

/**
 * Contrast, Light and Invert on a byte value, as his 256-entry tables do: the value's whole part looked up, the
 * result clamped and rounded to a byte, halves to even as a Uint8ClampedArray rounds. v in 0..255.
 */
export const LUT8 = `
uniform vec3 u_lut; // contrast, light (in bytes), invert (0 or 1)
float lut8(float v) {
  float x = (floor(v) - 128.0) * u_lut.x + 128.0 + u_lut.y;
  if (u_lut.z > 0.5) x = 255.0 - x;
  return roundEven(clamp(x, 0.0, 255.0));
}
vec3 lut8(vec3 v) { return vec3(lut8(v.r), lut8(v.g), lut8(v.b)); }
`;

/** The uniform LUT8 reads, from a layer's tone. */
export const lutUniform = (tone: { contrast: number; light: number; invert: boolean }) => [tone.contrast, tone.light * 255, tone.invert ? 1 : 0];
