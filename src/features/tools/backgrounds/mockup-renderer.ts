// Stand-in WebGL2 renderer for the ticket 01 mockup. Our own shader written from general techniques
// (value noise, domain warping, palette ramps); it does NOT reproduce the 27 real looks. Each look maps to
// the nearest of six families so the mockup reads like real backgrounds. Ticket 03 replaces this file with
// the real renderer and one module per look; the effects are stand-ins too (mockup-effects.ts).
//
// Two passes, each a small program: the look's family draws the scene once into a texture, then the effects
// that are on read it. One program holding every family and effect took minutes to compile with Windows' D3D
// compiler (it inlines every scene read) and froze the browser; these take well under a second.
import { EFFECT_DEFINES, EFFECT_GLSL, effectSwitches, effectUniforms } from "./mockup-effects";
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

const FAMILIES = ["mesh", "silk", "curtains", "radial", "paper", "contours"];

const HEADER = `#version 300 es
precision highp float;
precision highp sampler2D;`;

// Both passes: palette, time, size and the noise helpers.
const COMMON = `
uniform vec2 uRes;
uniform float uTime, uDpr;
uniform vec3 uCols[6];
uniform int uN;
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
float roundedBox(vec2 p, vec2 b, float r) { vec2 q = abs(p) - b + r; return length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - r; }
`;

// The families; a scene program is compiled with one of them as FAMILY.
const LOOKS = `
uniform int uVar;
uniform float uSize, uWarp, uExtra, uSeed;
uniform vec2 uCentre, uMirror;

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
  return FAMILY(p, uTime);
}
`;

// Print screens for the effects pass.
const SCREENS = `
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
`;

/** Pass 1 for one family (LOOK_FAMILY's mode): the scene, gamma-encoded so 8-bit targets keep dark shades. */
export function sceneSource(mode: number) {
  return `${HEADER}
#define FAMILY ${FAMILIES[mode] ?? FAMILIES[0]}
${COMMON}${LOOKS}
void main() { outColor = vec4(pow(max(scene(gl_FragCoord.xy), 0.0), vec3(1.0 / 2.2)), 1.0); }`;
}

/** Pass 2 for a set of effects (effectSwitches): reads the scene pass as often as those effects need. */
export function effectsSource(switches: string) {
  return `${HEADER}
${EFFECT_DEFINES}
${switches}
${COMMON}
uniform sampler2D uScene;
vec3 scene(vec2 frag) { return pow(texture(uScene, frag / uRes).rgb, vec3(2.2)); }
${SCREENS}${EFFECT_GLSL}
void main() {
  vec3 col = finish(readScene(pixelate(gl_FragCoord.xy)));
  outColor = vec4(grain(pow(max(col, 0.0), vec3(1.0 / 2.2))), 1.0);
}`;
}

let webgl2: boolean | undefined;
/**
 * Asked once per page. Some browsers hand out a context that is already lost (no GPU); that counts as none. The
 * test context is given back at once, so it doesn't count against the browser's limit on live contexts.
 */
export function hasWebGL2() {
  if (webgl2 === undefined) {
    const gl = document.createElement("canvas").getContext("webgl2");
    webgl2 = Boolean(gl && !gl.isContextLost());
    gl?.getExtension("WEBGL_lose_context")?.loseContext();
  }
  return webgl2;
}

const toLinear = (hex: string) => {
  const n = parseInt(hex.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((c) => Math.pow(c / 255, 2.2));
};

type Program = {
  program: WebGLProgram;
  fragment: WebGLShader;
  state: "linking" | "ready" | "failed";
  loc: Map<string, WebGLUniformLocation | null>;
};

/** What a render did: drew, is still waiting for its programs to link, or can't (they failed). */
export type Drawn = "drawn" | "waiting" | "failed";

// A canvas keeps its renderer for as long as it is on the page. React can stop a canvas's effect and start it
// again without removing the canvas (a page kept hidden for Back, Strict Mode), and a canvas never gets a second
// context: one given back is gone for good.
const renderers = new WeakMap<HTMLCanvasElement | OffscreenCanvas, MockupRenderer>();

export class MockupRenderer {
  private gl: WebGL2RenderingContext;
  private vertex!: WebGLShader;
  private parallel: KHR_parallel_shader_compile | null = null;
  private programs = new Map<string, Program>();
  private target: { texture: WebGLTexture; framebuffer: WebGLFramebuffer; width: number; height: number; float: boolean } | null = null;
  private restored?: () => void;
  // When the GPU drops the context (a driver reset, sleep, memory pressure), asking for it back lets the browser
  // restore it; everything the context held is made again then.
  private onLost = (event: Event) => event.preventDefault();
  private onRestored = () => {
    this.setUp();
    this.restored?.();
  };

  private constructor(gl: WebGL2RenderingContext, restored?: () => void) {
    this.gl = gl;
    this.restored = restored;
    this.setUp();
    const canvas = gl.canvas as EventTarget;
    canvas.addEventListener("webglcontextlost", this.onLost);
    canvas.addEventListener("webglcontextrestored", this.onRestored);
  }

  /** What every draw needs: the vertex shader and the one triangle that covers the canvas. */
  private setUp() {
    const { gl } = this;
    this.programs.clear();
    this.target = null;
    this.parallel = gl.getExtension("KHR_parallel_shader_compile");
    this.vertex = gl.createShader(gl.VERTEX_SHADER)!;
    gl.shaderSource(this.vertex, VERTEX);
    gl.compileShader(this.vertex);
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
  }

  /**
   * The canvas's renderer, made the first time. Null when WebGL2 is unavailable; callers fall back to the CSS
   * stand-in. The canvas stays transparent until the first frame is drawn, so whatever is behind it shows while
   * the programs link. `restored` is called when a lost context comes back.
   */
  static create(canvas: HTMLCanvasElement | OffscreenCanvas, preserve = false, restored?: () => void): MockupRenderer | null {
    const kept = renderers.get(canvas);
    if (kept) return kept;
    const gl = canvas.getContext("webgl2", { antialias: false, depth: false, preserveDrawingBuffer: preserve, powerPreference: "high-performance" }) as WebGL2RenderingContext | null;
    if (!gl || gl.isContextLost()) return null;
    const renderer = new MockupRenderer(gl, restored);
    renderers.set(canvas, renderer);
    return renderer;
  }

  /** True while the GPU has dropped the context; nothing draws until the browser gives it back. */
  get lost() {
    return this.gl.isContextLost();
  }

  /** Starts linking the program the first time it is asked for; never waits for the link to finish. */
  private program(key: string, source: () => string): Program {
    const { gl } = this;
    let entry = this.programs.get(key);
    if (!entry) {
      const fragment = gl.createShader(gl.FRAGMENT_SHADER)!;
      gl.shaderSource(fragment, source());
      gl.compileShader(fragment);
      const program = gl.createProgram()!;
      gl.attachShader(program, this.vertex);
      gl.attachShader(program, fragment);
      gl.bindAttribLocation(program, 0, "aPos");
      gl.linkProgram(program);
      entry = { program, fragment, state: "linking", loc: new Map() };
      this.programs.set(key, entry);
    }
    if (entry.state === "linking") {
      // Asking for LINK_STATUS before the driver is done would block the page until it is.
      if (this.parallel && !gl.getProgramParameter(entry.program, this.parallel.COMPLETION_STATUS_KHR)) return entry;
      entry.state = gl.getProgramParameter(entry.program, gl.LINK_STATUS) ? "ready" : "failed";
      if (entry.state === "failed" && !gl.isContextLost()) {
        const log = gl.getShaderInfoLog(entry.fragment) || gl.getProgramInfoLog(entry.program);
        if (log) console.error(log);
      }
    }
    return entry;
  }

  private u(program: Program, name: string) {
    if (!program.loc.has(name)) program.loc.set(name, this.gl.getUniformLocation(program.program, name));
    return program.loc.get(name)!;
  }

  /** The scene pass's texture at this size: half-float where it can be drawn to, so highlights keep above 1. */
  private sceneTarget(width: number, height: number) {
    const { gl } = this;
    if (!this.target) {
      const texture = gl.createTexture()!;
      gl.bindTexture(gl.TEXTURE_2D, texture);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      // Glass and lens effects read past the edges; mirroring keeps those reads in the picture.
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.MIRRORED_REPEAT);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.MIRRORED_REPEAT);
      const float = Boolean(gl.getExtension("EXT_color_buffer_float"));
      this.target = { texture, framebuffer: gl.createFramebuffer()!, width: 0, height: 0, float };
    }
    const target = this.target;
    if (target.width !== width || target.height !== height) {
      gl.bindTexture(gl.TEXTURE_2D, target.texture);
      gl.texImage2D(gl.TEXTURE_2D, 0, target.float ? gl.RGBA16F : gl.RGBA8, width, height, 0, gl.RGBA, target.float ? gl.HALF_FLOAT : gl.UNSIGNED_BYTE, null);
      gl.bindFramebuffer(gl.FRAMEBUFFER, target.framebuffer);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, target.texture, 0);
      target.width = width;
      target.height = height;
    }
    return target;
  }

  private shared(program: Program, design: Design, time: number, width: number, height: number, dpr: number) {
    const { gl } = this;
    const cols = design.cols.slice(0, 6);
    const flat = new Float32Array(18);
    cols.forEach((c, i) => flat.set(toLinear(c), i * 3));
    gl.uniform3fv(this.u(program, "uCols"), flat);
    gl.uniform1i(this.u(program, "uN"), Math.max(cols.length, 2));
    gl.uniform2f(this.u(program, "uRes"), width, height);
    gl.uniform1f(this.u(program, "uTime"), time);
    gl.uniform1f(this.u(program, "uDpr"), dpr);
  }

  render(design: Design, time: number, width: number, height: number, dpr: number): Drawn {
    const { gl } = this;
    if (gl.isContextLost()) return "waiting";
    const [mode, variant] = LOOK_FAMILY[design.look] ?? [0, 0];
    const switches = effectSwitches(design.effects);
    // Both are asked for before either is checked, so they link side by side.
    const scene = this.program(`scene ${mode}`, () => sceneSource(mode));
    const effects = this.program(switches, () => effectsSource(switches));
    if (scene.state === "failed" || effects.state === "failed") return "failed";
    if (scene.state !== "ready" || effects.state !== "ready") return "waiting";
    if (gl.canvas.width !== width || gl.canvas.height !== height) {
      gl.canvas.width = width;
      gl.canvas.height = height;
    }
    const target = this.sceneTarget(width, height);
    gl.viewport(0, 0, width, height);

    gl.bindTexture(gl.TEXTURE_2D, null);
    gl.bindFramebuffer(gl.FRAMEBUFFER, target.framebuffer);
    gl.useProgram(scene.program);
    this.shared(scene, design, time, width, height, dpr);
    gl.uniform1i(this.u(scene, "uVar"), variant);
    gl.uniform1f(this.u(scene, "uSize"), design.size);
    gl.uniform1f(this.u(scene, "uWarp"), design.warp);
    gl.uniform1f(this.u(scene, "uExtra"), design.extra);
    gl.uniform1f(this.u(scene, "uSeed"), design.seed * 1.37 + 0.5);
    gl.uniform2f(this.u(scene, "uCentre"), design.centre[0], design.centre[1]);
    gl.uniform2f(this.u(scene, "uMirror"), design.mirrorX ? 1 : 0, design.mirrorY ? 1 : 0);
    gl.drawArrays(gl.TRIANGLES, 0, 3);

    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.useProgram(effects.program);
    this.shared(effects, design, time, width, height, dpr);
    gl.uniform4fv(this.u(effects, "uFx"), effectUniforms(design.effects));
    gl.uniform1i(this.u(effects, "uScene"), 0);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, target.texture);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    return "drawn";
  }

  /** Gives the context back, for a canvas that has left the page. */
  destroy() {
    const canvas = this.gl.canvas;
    renderers.delete(canvas);
    (canvas as EventTarget).removeEventListener("webglcontextlost", this.onLost);
    (canvas as EventTarget).removeEventListener("webglcontextrestored", this.onRestored);
    this.gl.getExtension("WEBGL_lose_context")?.loseContext();
  }
}

// Stills for thumbnails: one shared hidden renderer draws each still, then it is copied into the
// thumbnail's own 2D canvas. A small queue keeps a picker full of stills from blocking a frame; a still whose
// programs are still linking waits its turn while the others draw.
let still: { canvas: HTMLCanvasElement; renderer: MockupRenderer | null } | null = null;
const queue: { design: Design; target: HTMLCanvasElement; time: number }[] = [];
let scheduled = false;

function drain() {
  scheduled = false;
  // While the GPU has dropped the context, the stills wait; its return starts them again.
  if (still!.renderer!.lost) return;
  const started = performance.now();
  for (const job of queue.splice(0)) {
    if (!job.target.isConnected) continue;
    if (performance.now() - started > 8) {
      queue.push(job);
      continue;
    }
    const { width, height } = job.target;
    const drawn = still!.renderer!.render(job.design, job.time, width, height, Math.max(1, width / 160));
    if (drawn === "drawn") job.target.getContext("2d")?.drawImage(still!.canvas, 0, 0);
    else if (drawn === "waiting") queue.push(job);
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
  if (!hasWebGL2()) return false;
  if (!still) {
    const canvas = document.createElement("canvas");
    still = { canvas, renderer: MockupRenderer.create(canvas, true, schedule) };
  }
  if (!still.renderer) return false;
  const existing = queue.findIndex((job) => job.target === target);
  if (existing >= 0) queue.splice(existing, 1);
  queue.push({ design, target, time });
  schedule();
  return true;
}
