// Stand-in WebGL2 renderer for the ticket 01 mockup. Our own shader written from general techniques
// (value noise, domain warping, palette ramps); it does NOT reproduce the 27 real looks. Each look maps to
// the nearest of six families so the mockup reads like real backgrounds. Ticket 03 replaces this file with
// the real renderer and one module per look; only a handful of effects are suggested here.
import type { Design } from "./mockup-state";

type Family = [mode: number, variant: number];

// mode: 0 mesh, 1 silk, 2 curtains, 3 radial, 4 paper, 5 contours
const LOOK_FAMILY: Record<string, Family> = {
  folio: [4, 0], dune: [4, 1], wash: [0, 0], frost: [0, 2], haze: [0, 0], mesh: [0, 0], bokeh: [0, 1],
  flow: [1, 0], satin: [1, 0], ribbons: [1, 0], liquid: [1, 1], chrome: [1, 1], caustics: [1, 2], drift: [1, 3],
  aurora: [2, 0], blinds: [2, 1], flame: [2, 2], beam: [2, 3],
  orb: [3, 0], horizon: [3, 1], halo: [3, 2], ring: [3, 3], eclipse: [3, 4], swirl: [3, 5], rays: [3, 6], edge: [3, 7],
  contours: [5, 0],
};

const VERTEX = `#version 300 es
in vec2 aPos;
void main() { gl_Position = vec4(aPos, 0.0, 1.0); }`;

const FRAGMENT = `#version 300 es
precision highp float;
uniform vec2 uRes;
uniform float uTime, uDpr;
uniform vec3 uCols[6];
uniform int uN, uMode, uVar;
uniform float uSize, uWarp, uExtra, uSeed;
uniform vec2 uCentre, uMirror;
uniform float uGrain, uGrainSize, uVignette, uPixel, uHalftone, uDither, uScan, uBloom, uPrism;
uniform int uHalftoneMode, uDitherMode;
out vec4 outColor;

const float TAU = 6.2831853;

float hash(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
float noise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1, 0)), u.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), u.x), u.y);
}
float fbm(vec2 p) {
  float v = 0.0, a = 0.5;
  mat2 r = mat2(0.8, -0.6, 0.6, 0.8);
  for (int i = 0; i < 5; i++) { v += a * noise(p); p = r * p * 2.02 + 17.1; a *= 0.5; }
  return v;
}
// three octaves: broad, smooth forms for folds and bands
float fbm3(vec2 p) {
  float v = 0.0, a = 0.55;
  mat2 r = mat2(0.8, -0.6, 0.6, 0.8);
  for (int i = 0; i < 3; i++) { v += a * noise(p); p = r * p * 1.9 + 11.3; a *= 0.45; }
  return v / 0.9;
}
vec3 ramp(float t) {
  t = clamp(t, 0.0, 1.0) * float(uN - 1);
  int i = int(floor(t));
  float f = smoothstep(0.0, 1.0, fract(t));
  return mix(uCols[min(i, uN - 1)], uCols[min(i + 1, uN - 1)], f);
}
float luma(vec3 c) { return dot(c, vec3(0.2126, 0.7152, 0.0722)); }

vec3 mesh(vec2 p, float T) {
  vec2 w = vec2(fbm(p * 1.3 + vec2(T * 0.07, uSeed)), fbm(p * 1.3 + vec2(5.2 - T * 0.06, uSeed + 3.1))) - 0.5;
  vec2 q = p + w * (0.3 + uWarp * 1.4);
  if (uVar == 1) {
    vec3 col = uCols[0] * (0.7 + 0.5 * fbm(p * 0.8));
    for (int i = 0; i < 16; i++) {
      float fi = float(i);
      vec2 c = vec2(hash(vec2(fi, uSeed)), hash(vec2(uSeed, fi + 3.0))) * 3.2 - 1.6;
      c += 0.25 * vec2(sin(T * 0.21 + fi * 1.7), cos(T * 0.17 + fi * 2.3));
      float r = 0.08 + 0.22 * hash(vec2(fi, 9.0 + uSeed));
      float d = length(p - c);
      float disc = smoothstep(r, r * (0.55 - 0.4 * uExtra), d) * (0.35 + 0.5 * hash(vec2(fi, 4.0)));
      col += uCols[1 + i % max(uN - 1, 1)] * disc;
    }
    return col;
  }
  vec3 acc = uCols[0] * 0.55;
  float total = 0.55;
  for (int i = 1; i < 6; i++) {
    if (i >= uN) break;
    float fi = float(i);
    vec2 c = vec2(sin(T * 0.23 * (0.6 + 0.13 * fi) + fi * 2.1 + uSeed), cos(T * 0.19 * (0.5 + 0.17 * fi) + fi * 1.3 + uSeed * 1.7)) * 0.8;
    float d = length(q - c);
    float soft = uVar == 2 ? 1.6 : 2.6;
    float wgt = exp(-d * d * soft) * 1.5;
    acc += uCols[i] * wgt;
    total += wgt;
  }
  vec3 col = acc / total;
  if (uVar == 0) col += 0.06 * smoothstep(0.02, 0.0, abs(q.x * 0.6 + q.y - 0.2 * sin(T * 0.2))) * (0.4 + uExtra);
  return col;
}

vec3 silk(vec2 p, float T) {
  vec2 q = p * 0.75;
  float a = fbm3(q + vec2(T * 0.05, -T * 0.035) + uSeed);
  float b = fbm3(q * 1.2 + 2.6 * a * (0.3 + uWarp) + vec2(-T * 0.04, T * 0.05));
  if (uVar == 3) {
    float t = smoothstep(-1.25, 1.25, p.y + p.x * 0.35 + 1.6 * (b - 0.5) * (0.6 + uWarp * 1.6) * (0.6 + uExtra));
    return ramp(t);
  }
  if (uVar == 2) {
    vec2 r = q * 2.2 + vec2(b, a) * 2.0 * (0.4 + uWarp) + T * 0.05;
    float n = fbm(r);
    float lines = pow(1.0 - abs(sin(n * TAU * 1.5)), 6.0 + uExtra * 10.0);
    return ramp(0.15 + 0.35 * a) + ramp(1.0) * lines * 0.9;
  }
  float f = q.x * 0.6 + q.y * 0.4 + 1.5 * b * (0.4 + uWarp);
  float s = 0.5 + 0.5 * sin(f * 3.4);
  float t = uVar == 1 ? pow(s, 2.2) : smoothstep(0.0, 1.0, s);
  vec3 col = ramp(t);
  float sheen = pow(max(0.0, sin(f * 3.4 + 1.1)), uVar == 1 ? 30.0 : 10.0 + 18.0 * (1.0 - uExtra));
  return col + sheen * (uVar == 1 ? 0.7 : 0.22) * ramp(1.0);
}

vec3 curtains(vec2 p, float T) {
  if (uVar == 1) {
    vec2 d = p - vec2(0.15, -0.05);
    float window = smoothstep(0.75, 0.35, abs(d.x + d.y * 0.35)) * smoothstep(0.85, 0.45, abs(d.y));
    float slats = smoothstep(0.35, 0.65, abs(fract((p.y + p.x * 0.35) * (5.0 + uExtra * 10.0) + T * 0.02) - 0.5) * 2.0);
    float leaf = 0.85 + 0.15 * fbm(p * 3.0 + T * 0.15);
    return ramp(0.15 + 0.85 * window * slats * leaf);
  }
  if (uVar == 2) {
    float n = fbm(vec2(p.x * 2.2 + uSeed, p.y * 1.4 - T * 0.55));
    float h = 1.0 - (p.y + 1.15) / (1.0 + uExtra * 1.6);
    float t = clamp(h + (n - 0.5) * (0.7 + uWarp), 0.0, 1.0);
    return ramp(pow(t, 1.4));
  }
  if (uVar == 3) {
    float ang = (uExtra - 0.5) * 2.4;
    vec2 n = vec2(cos(ang), sin(ang));
    float d = dot(p, n) + 0.15 * sin(T * 0.15);
    float beam = exp(-d * d * 5.0) * (0.75 + 0.25 * fbm(p * 2.0 + T * 0.1));
    return ramp(0.2 + 0.8 * beam);
  }
  float x = p.x * 1.1 + 0.8 * (fbm(vec2(p.x * 0.7 + uSeed, T * 0.08)) - 0.5) * (0.5 + uWarp * 1.5);
  float rays = fbm(vec2(x * 3.5, p.y * 0.35 - T * 0.12));
  float mask = smoothstep(-0.9, 0.3, p.y) * (1.0 - smoothstep(0.5, 1.3, p.y + 0.3 * sin(x * 2.0 + T * 0.2)));
  return ramp(clamp(pow(rays, 1.6) * mask * 2.2, 0.0, 1.0));
}

float roundedBox(vec2 p, vec2 b, float r) { vec2 q = abs(p) - b + r; return length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - r; }

vec3 radial(vec2 p, float T) {
  float r = length(p), a = atan(p.y, p.x);
  float n = fbm(p * 2.0 + vec2(T * 0.1, -T * 0.07) + uSeed);
  if (uVar == 0) {
    float R = 0.62;
    if (r < R) {
      vec2 s = p / R;
      float z = sqrt(max(0.0, 1.0 - dot(s, s)));
      float inside = fbm(s * 2.2 + vec2(T * 0.12, 0) + n * (1.0 + uWarp * 2.0));
      vec3 col = ramp(0.25 + 0.75 * inside) * (0.55 + 0.45 * dot(normalize(vec3(s, z)), normalize(vec3(-0.5, 0.6, 0.6))));
      float spec = pow(max(0.0, dot(reflect(vec3(0, 0, -1), vec3(s, z)), normalize(vec3(-0.4, 0.5, 0.8)))), 40.0) * uExtra;
      return col + spec;
    }
    return mix(uCols[0], ramp(0.5), exp(-(r - R) * 6.0) * 0.35);
  }
  if (uVar == 1) {
    float y = p.y + 0.3 * (fbm(vec2(p.x * 1.4, T * 0.1 + uSeed)) - 0.5) * (0.5 + uWarp * 1.5);
    return ramp(smoothstep(1.15, -1.15, y));
  }
  if (uVar == 2) {
    float R = 0.55 + 0.04 * sin(T * 0.4);
    float shape = mix(roundedBox(p, vec2(0.62, 0.42), 0.18), r - R, smoothstep(0.0, 0.6, uWarp));
    float t = smoothstep(0.35 + uExtra * 0.5, -0.2, shape) * (0.75 + 0.35 * n);
    return ramp(t);
  }
  if (uVar == 3 || uVar == 4) {
    float R = 0.55;
    float d = r - R - 0.04 * (n - 0.5);
    float glow = exp(-d * d * (90.0 - uExtra * 60.0));
    vec3 col = uCols[0] + ramp(0.35 + 0.65 * fract(a / TAU + T * 0.03)) * glow * 1.4;
    if (uVar == 4) {
      float disc = smoothstep(R - 0.005, R - 0.03, length(p - vec2(0.05 + uExtra * 0.1, -0.03)));
      col = mix(col + ramp(0.8) * exp(-max(d, 0.0) * 3.0) * 0.4, uCols[0], disc);
    }
    return col;
  }
  if (uVar == 5) {
    float twist = (1.5 + uExtra * 4.0) / (r + 0.35);
    vec2 sp = vec2(cos(a + twist + T * 0.15), sin(a + twist + T * 0.15)) * r;
    float t = fbm(sp * 2.4 + uSeed) * smoothstep(1.6, 0.0, r) * 1.5;
    return ramp(t);
  }
  if (uVar == 6) {
    float ray = pow(0.5 + 0.5 * sin(a * 11.0 + n * 4.0 + T * 0.1), 3.0) * exp(-r * 1.1);
    float core = exp(-r * r * (30.0 - uExtra * 24.0));
    return ramp(clamp(ray * 0.9 + core, 0.0, 1.0));
  }
  float d = abs(roundedBox(p, vec2(0.7, 0.45), 0.12));
  float glow = exp(-d * d * (500.0 - uExtra * 420.0)) + 0.35 * exp(-d * 6.0);
  return uCols[0] + ramp(0.25 + 0.75 * fract(a / TAU + T * 0.06)) * glow;
}

vec3 paper(vec2 p, float T) {
  vec2 L = normalize(vec2(-0.6, 0.8));
  float shade = 0.0;
  if (uVar == 1) {
    float y = p.y * 3.0 + 0.9 * fbm(vec2(p.x * 1.2 + uSeed, T * 0.03)) * (0.6 + uWarp * 2.0);
    float s = sin(y * 3.14159);
    shade = sign(cos(y * 3.14159)) * (1.0 - abs(s)) * (0.25 + uExtra * 0.4);
  } else {
    for (int k = 0; k < 4; k++) {
      float fk = float(k);
      float ang = uSeed * 0.7 + fk * 1.9 + 0.05 * sin(T * 0.1 + fk);
      vec2 n = vec2(cos(ang), sin(ang));
      float s = dot(p, n) - (hash(vec2(fk, uSeed)) - 0.5) * 1.2;
      shade += sign(s) * dot(n, L) * 0.07 * (1.0 - smoothstep(0.0, 1.6, abs(s))) * (0.6 + uWarp);
    }
  }
  float band = exp(-pow(dot(p, vec2(0.8, 0.6)) - 0.25 + 0.15 * sin(T * 0.12), 2.0) * 2.5);
  float fibre = (noise(p * vec2(60.0, 6.0)) - 0.5) * 0.04;
  return ramp(clamp(0.4 + shade * 2.0 + band * (0.25 + uExtra * 0.6) + fibre, 0.0, 1.0));
}

vec3 contours(vec2 p, float T) {
  float h = fbm(p * 1.1 + vec2(T * 0.025, uSeed)) + 0.25 * fbm(p * 3.0 - T * 0.02) * uWarp;
  float g = h * 16.0;
  float line = 1.0 - min(abs(fract(g - 0.5) - 0.5) / fwidth(g) * 0.8, 1.0);
  float major = step(0.5, fract(floor(g) / 5.0 + 0.1)) * step(fract(floor(g) / 5.0), 0.21);
  vec3 col = mix(uCols[0], ramp(0.15 + 0.45 * h), 0.35);
  return mix(col, mix(ramp(0.75), uCols[uN - 1], major), line * 0.9);
}

vec3 scene(vec2 frag) {
  float scale = min(uRes.x, uRes.y);
  vec2 p = (frag - 0.5 * uRes) / scale * 2.0;
  p.y = -p.y;
  p -= uCentre * vec2(uRes.x / scale, -1.0);
  if (uMirror.x > 0.5) p.x = abs(p.x);
  if (uMirror.y > 0.5) p.y = abs(p.y);
  p /= uSize;
  float T = uTime;
  if (uMode == 0) return mesh(p, T);
  if (uMode == 1) return silk(p, T);
  if (uMode == 2) return curtains(p, T);
  if (uMode == 3) return radial(p, T);
  if (uMode == 4) return paper(p, T);
  return contours(p, T);
}

float bayer(vec2 f) {
  ivec2 i = ivec2(mod(f, 4.0));
  int m[16] = int[16](0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5);
  return (float(m[i.y * 4 + i.x]) + 0.5) / 16.0;
}

float dots(vec2 frag, float cell, float angle, float coverage) {
  mat2 r = mat2(cos(angle), -sin(angle), sin(angle), cos(angle));
  vec2 g = r * frag / cell;
  float d = length(fract(g) - 0.5);
  float radius = sqrt(clamp(coverage, 0.0, 1.0)) * 0.62;
  return smoothstep(radius + 0.06, radius - 0.06, d);
}

void main() {
  vec2 frag = gl_FragCoord.xy;
  if (uPixel > 0.0) { float ps = mix(4.0, 28.0, uPixel) * uDpr; frag = (floor(frag / ps) + 0.5) * ps; }
  vec3 col = scene(frag);
  if (uPrism > 0.0) {
    vec2 off = (frag - 0.5 * uRes) * uPrism * 0.03;
    col = vec3(scene(frag + off).r, col.g, scene(frag - off).b);
  }
  if (uBloom > 0.0) col += col * smoothstep(0.55, 1.0, luma(col)) * uBloom * 0.6;
  if (uHalftone > 0.0) {
    float cell = mix(5.0, 18.0, uHalftone) * uDpr;
    vec3 s = clamp(pow(col, vec3(1.0 / 2.2)), 0.0, 1.0);
    if (uHalftoneMode == 0) {
      vec3 ink = vec3(dots(frag, cell, 0.26, 1.0 - s.r), dots(frag, cell, 1.31, 1.0 - s.g), dots(frag, cell, 0.0, 1.0 - s.b));
      col = pow(vec3(1.0) - ink * 0.92, vec3(2.2)) * pow(vec3(0.98, 0.97, 0.94), vec3(2.2));
    } else if (uHalftoneMode == 1) {
      col = mix(vec3(0.94, 0.93, 0.9), vec3(0.01), dots(frag, cell, 0.785, 1.0 - luma(s)));
    } else {
      col = mix(vec3(0.94, 0.93, 0.9), col, dots(frag, cell, 0.785, 0.25 + 0.75 * (1.0 - luma(s))));
    }
  }
  if (uDither > 0.0) {
    float cell = mix(1.0, 5.0, uDither) * uDpr;
    float b = bayer(floor(frag / cell));
    float l = clamp(pow(luma(col), 1.0 / 2.2), 0.0, 1.0);
    if (uDitherMode == 0) col = pow(floor(pow(col, vec3(1.0 / 2.2)) * 3.0 + b) / 3.0, vec3(2.2));
    else if (uDitherMode == 1) col = mix(uCols[0], uCols[uN - 1], step(b, l));
    else col = vec3(step(b, l));
  }
  if (uScan > 0.0) col *= 1.0 - uScan * 0.45 * (0.5 + 0.5 * sin(frag.y * 3.14159 / (1.5 * uDpr)));
  if (uVignette > 0.0) {
    vec2 v = (gl_FragCoord.xy / uRes - 0.5) * 2.0;
    col *= 1.0 - uVignette * smoothstep(0.35, 1.5, length(v));
  }
  vec3 srgb = pow(max(col, 0.0), vec3(1.0 / 2.2));
  if (uGrain > 0.0) srgb += (hash(floor(gl_FragCoord.xy / (uDpr * mix(1.0, 3.0, uGrainSize))) + fract(uTime * 7.0)) - 0.5) * uGrain * 0.28;
  outColor = vec4(srgb, 1.0);
}`;

/** Effects the stand-in suggests; every other effect only shows with the real renderer (ticket 04). */
export const SUGGESTED_EFFECTS = new Set(["bloom", "prism", "vignette", "pixel", "halftone", "dither", "scan", "grain"]);

const toLinear = (hex: string) => {
  const n = parseInt(hex.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((c) => Math.pow(c / 255, 2.2));
};

export class MockupRenderer {
  private gl: WebGL2RenderingContext;
  private program: WebGLProgram;
  private loc = new Map<string, WebGLUniformLocation | null>();

  private constructor(gl: WebGL2RenderingContext, program: WebGLProgram) {
    this.gl = gl;
    this.program = program;
  }

  /** Null when WebGL2 or the shader is unavailable; callers fall back to the CSS stand-in. */
  static create(canvas: HTMLCanvasElement | OffscreenCanvas, preserve = false): MockupRenderer | null {
    const gl = canvas.getContext("webgl2", { antialias: false, alpha: false, preserveDrawingBuffer: preserve, powerPreference: "high-performance" }) as WebGL2RenderingContext | null;
    if (!gl) return null;
    const shader = (type: number, source: string) => {
      const s = gl.createShader(type)!;
      gl.shaderSource(s, source);
      gl.compileShader(s);
      return gl.getShaderParameter(s, gl.COMPILE_STATUS) ? s : (console.error(gl.getShaderInfoLog(s)), null);
    };
    const vs = shader(gl.VERTEX_SHADER, VERTEX), fs = shader(gl.FRAGMENT_SHADER, FRAGMENT);
    if (!vs || !fs) return null;
    const program = gl.createProgram()!;
    gl.attachShader(program, vs);
    gl.attachShader(program, fs);
    gl.bindAttribLocation(program, 0, "aPos");
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) return null;
    gl.useProgram(program);
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    return new MockupRenderer(gl, program);
  }

  private u(name: string) {
    if (!this.loc.has(name)) this.loc.set(name, this.gl.getUniformLocation(this.program, name));
    return this.loc.get(name)!;
  }

  render(design: Design, time: number, width: number, height: number, dpr: number) {
    const { gl } = this;
    if (gl.canvas.width !== width || gl.canvas.height !== height) {
      gl.canvas.width = width;
      gl.canvas.height = height;
    }
    gl.viewport(0, 0, width, height);
    const [mode, variant] = LOOK_FAMILY[design.look] ?? [0, 0];
    const cols = design.cols.slice(0, 6);
    const flat = new Float32Array(18);
    cols.forEach((c, i) => flat.set(toLinear(c), i * 3));
    gl.uniform3fv(this.u("uCols"), flat);
    gl.uniform1i(this.u("uN"), Math.max(cols.length, 2));
    gl.uniform1i(this.u("uMode"), mode);
    gl.uniform1i(this.u("uVar"), variant);
    gl.uniform2f(this.u("uRes"), width, height);
    gl.uniform1f(this.u("uTime"), time);
    gl.uniform1f(this.u("uDpr"), dpr);
    gl.uniform1f(this.u("uSize"), design.size);
    gl.uniform1f(this.u("uWarp"), design.warp);
    gl.uniform1f(this.u("uExtra"), design.extra);
    gl.uniform1f(this.u("uSeed"), design.seed * 1.37 + 0.5);
    gl.uniform2f(this.u("uCentre"), design.centre[0], design.centre[1]);
    gl.uniform2f(this.u("uMirror"), design.mirrorX ? 1 : 0, design.mirrorY ? 1 : 0);
    const fx = (id: string) => design.effects.find((e) => e.id === id);
    const amount = (id: string) => fx(id)?.a ?? 0;
    gl.uniform1f(this.u("uGrain"), amount("grain"));
    gl.uniform1f(this.u("uGrainSize"), fx("grain")?.b ?? 0.5);
    gl.uniform1f(this.u("uVignette"), amount("vignette"));
    gl.uniform1f(this.u("uPixel"), fx("pixel") ? Math.max(amount("pixel"), 0.01) : 0);
    gl.uniform1f(this.u("uHalftone"), fx("halftone") ? Math.max(amount("halftone"), 0.01) : 0);
    gl.uniform1i(this.u("uHalftoneMode"), fx("halftone")?.modes[0] ?? 0);
    gl.uniform1f(this.u("uDither"), fx("dither") ? Math.max(amount("dither"), 0.01) : 0);
    gl.uniform1i(this.u("uDitherMode"), fx("dither")?.modes[0] ?? 0);
    gl.uniform1f(this.u("uScan"), fx("scan") ? Math.max(amount("scan"), 0.1) : 0);
    gl.uniform1f(this.u("uBloom"), amount("bloom"));
    gl.uniform1f(this.u("uPrism"), amount("prism"));
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }

  destroy() {
    this.gl.getExtension("WEBGL_lose_context")?.loseContext();
  }
}

// Stills for thumbnails: one shared hidden renderer draws each still, then it is copied into the
// thumbnail's own 2D canvas. A small queue keeps a picker full of stills from blocking a frame.
let still: { canvas: HTMLCanvasElement; renderer: MockupRenderer | null } | null = null;
const queue: { design: Design; target: HTMLCanvasElement; time: number }[] = [];
let scheduled = false;

function drain() {
  scheduled = false;
  const started = performance.now();
  while (queue.length && performance.now() - started < 8) {
    const job = queue.shift()!;
    if (!job.target.isConnected) continue;
    const { width, height } = job.target;
    still!.renderer!.render(job.design, job.time, width, height, Math.max(1, width / 160));
    job.target.getContext("2d")?.drawImage(still!.canvas, 0, 0);
  }
  if (queue.length) schedule();
}

function schedule() {
  if (scheduled) return;
  scheduled = true;
  requestAnimationFrame(drain);
}

/** Draws a still of `design` into `target` (soon, not now). Returns false when WebGL2 is unavailable. */
export function queueStill(design: Design, target: HTMLCanvasElement, time = 6): boolean {
  if (!still) {
    const canvas = document.createElement("canvas");
    still = { canvas, renderer: MockupRenderer.create(canvas, true) };
  }
  if (!still.renderer) return false;
  const existing = queue.findIndex((job) => job.target === target);
  if (existing >= 0) queue.splice(existing, 1);
  queue.push({ design, target, time });
  schedule();
  return true;
}
