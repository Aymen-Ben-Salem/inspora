/*
 * THROWAWAY: Image Effects ticket 03, the engine test. Ticket 04 deletes this folder.
 *
 * The five test effects on the GPU (WebGL2), the same maths as cpu.ts, framework-free so it runs on the page's
 * canvas or on an OffscreenCanvas in a worker. Halftone and Dither read their small grid back and do the serial
 * part on the CPU (tone stretch, error diffusion), as a GPU engine would have to.
 */
import { gridSize, hash, NOISE, prepareGrid, reededTables, rgbOf, type EffectId, type Settings } from "./cpu";

type Gl = WebGL2RenderingContext;
type Format = "rgba8" | "rgba16f" | "rgba32f";
type Tex = { tex: WebGLTexture; w: number; h: number; fmt: Format; levels: number; fb: WebGLFramebuffer | null };
type Uniform = { loc: WebGLUniformLocation; type: number; size: number };
type Program = { prog: WebGLProgram; uniforms: Map<string, Uniform>; units: Map<string, number> };
type Value = number | number[] | Float32Array | Int32Array | Tex;

const VS = `#version 300 es
void main() { vec2 p = vec2(float((gl_VertexID << 1) & 2), float(gl_VertexID & 2)); gl_Position = vec4(p * 2.0 - 1.0, 0.0, 1.0); }`;

const HEAD = `#version 300 es
precision highp float; precision highp int; precision highp sampler2D;
uniform vec2 u_size; uniform float u_grain; uniform int u_seed;
`;
const OUT = "out vec4 o;\n";
// the CPU's hash() and grain (cpu.ts grainRows), so both engines draw the same picture
const GRAIN = `
float hash(int x, int y, int seed) {
  uint h = (uint(x) * 0x27d4eb2du) ^ (uint(y) * 0x165667b1u) ^ (uint(seed) * 0x9e3779b1u);
  h = (h ^ (h >> 15u)) * 0x85ebca6bu; h = (h ^ (h >> 13u)) * 0xc2b2ae35u;
  return float(h ^ (h >> 16u)) / 4294967296.0;
}
float softLight(float b, float s) {
  if (s <= 0.5) return b - (1.0 - 2.0 * s) * b * (1.0 - b);
  float d = b <= 0.25 ? ((16.0 * b - 12.0) * b + 4.0) * b : sqrt(b);
  return b + (2.0 * s - 1.0) * (d - b);
}
float coarse(int i, int j) { return (128.0 + (hash(i, j, u_seed ^ 0x5bd1) - 0.5) * 70.0) / 255.0; }
vec3 grain(vec3 c, vec2 px) {
  if (u_grain <= 0.0) return c;
  float g = max(1.0, u_size.y / 1100.0), a0 = min(1.0, u_grain * 1.2), a1 = min(1.0, u_grain * 0.9);
  float s0 = (128.0 + (hash(int(floor(floor(px.x) / g)), int(floor(floor(px.y) / g)), u_seed) - 0.5) * 120.0) / 255.0;
  float cw = max(1.0, ceil(24.0 * u_size.x / u_size.y));
  vec2 q = clamp(vec2(px.x * cw / u_size.x, px.y * 24.0 / u_size.y) - 0.5, vec2(0.0), vec2(cw - 1.0, 23.0));
  ivec2 a = ivec2(floor(q)), b = min(a + 1, ivec2(int(cw) - 1, 23)); vec2 f = q - vec2(a);
  float s1 = mix(mix(coarse(a.x, a.y), coarse(b.x, a.y), f.x), mix(coarse(a.x, b.y), coarse(b.x, b.y), f.x), f.y);
  for (int k = 0; k < 3; k++) { float v = c[k]; v += (softLight(v, s0) - v) * a0; v += (softLight(v, s1) - v) * a1; c[k] = v; }
  return c;
}
`;

const FS: Record<string, string> = {
  // a smaller copy: 4 × 4 taps over each output texel's footprint, from the mip level that fits: an area average
  down: `${HEAD}${OUT}uniform sampler2D u_in; uniform vec2 u_inSize;
void main() {
  vec2 foot = u_inSize / u_size; float lod = max(0.0, log2(max(foot.x, foot.y) / 4.0));
  vec2 base = floor(gl_FragCoord.xy) * foot; vec4 acc = vec4(0.0);
  for (int j = 0; j < 4; j++) for (int i = 0; i < 4; i++) acc += textureLod(u_in, (base + (vec2(i, j) + 0.5) * foot * 0.25) / u_inSize, lod);
  o = acc / 16.0;
}`,
  // a box blur along one axis, edges clamped (texel reads, so it works on float textures without filtering)
  box: `${HEAD}${OUT}uniform sampler2D u_in; uniform int u_r; uniform ivec2 u_dir;
void main() {
  ivec2 p = ivec2(gl_FragCoord.xy), s = ivec2(u_size) - 1; vec4 acc = vec4(0.0);
  for (int i = -u_r; i <= u_r; i++) acc += texelFetch(u_in, clamp(p + u_dir * i, ivec2(0), s), 0);
  o = acc / float(2 * u_r + 1);
}`,
  halftone: `${HEAD}${OUT}${GRAIN}uniform sampler2D u_radius; uniform float u_cell, u_angle; uniform ivec2 u_n, u_ij0; uniform vec3 u_ink, u_paper;
void main() {
  vec2 px = gl_FragCoord.xy; float ca = cos(u_angle), sa = sin(u_angle);
  float u = (px.x * ca + px.y * sa) / u_cell, v = (-px.x * sa + px.y * ca) / u_cell;
  int ia = int(floor(u - 0.5)), ja = int(floor(v - 0.5)); float best = 0.0;
  for (int dj = 0; dj < 2; dj++) for (int di = 0; di < 2; di++) {
    int i = ia + di - u_ij0.x, j = ja + dj - u_ij0.y;
    if (i < 0 || j < 0 || i >= u_n.x || j >= u_n.y) continue;
    float r = texelFetch(u_radius, ivec2(i, j), 0).r;
    if (r == 0.0) continue;
    float du = (u - (float(ia + di) + 0.5)) * u_cell, dv = (v - (float(ja + dj) + 0.5)) * u_cell;
    best = max(best, min(1.0, r - sqrt(du * du + dv * dv) + 0.5));
  }
  o = vec4(grain(mix(u_paper, u_ink, best) / 255.0, px), 1.0);
}`,
  dither: `${HEAD}${OUT}${GRAIN}uniform sampler2D u_idx; uniform ivec2 u_grid; uniform vec3 u_tones[5];
void main() {
  vec2 px = gl_FragCoord.xy;
  ivec2 c = min(u_grid - 1, ivec2(floor(px * vec2(u_grid) / u_size)));
  int t = int(texelFetch(u_idx, c, 0).r * 255.0 + 0.5);
  o = vec4(grain(u_tones[t] / 255.0, px), 1.0);
}`,
  glass: `${HEAD}${OUT}${GRAIN}uniform sampler2D u_src, u_small, u_table; uniform float u_p, u_o0, u_al, u_k, u_b;
float rd(float x, float y, int c) {
  vec2 uv = (clamp(vec2(x, y), vec2(0.0), u_size - 1.0) + 0.5) / u_size;
  float v = mix(textureLod(u_src, uv, 0.0)[c], textureLod(u_small, uv, 0.0)[c], u_al) * 255.0;
  return clamp(floor((floor(v) - 128.0) * u_k + 128.0 + u_b + 0.5), 0.0, 255.0);
}
vec3 rib(float x, float y, vec4 t) {
  float sx = x + t.x; vec3 c = vec3(rd(sx + t.y, y, 0), rd(sx, y, 1), rd(sx - t.y, y, 2)) * t.z;
  return c + (255.0 - c) * (t.w * (0.45 + 0.00064 * (c.r + c.g + c.g + c.b)));
}
void main() {
  vec2 px = gl_FragCoord.xy; float x = px.x - 0.5, y = px.y - 0.5, u = (x - u_o0) / u_p, f = u - floor(u), hp = 0.5 / u_p;
  vec3 c = rib(x, y, texelFetch(u_table, ivec2(int(f * 1024.0), 0), 0));
  if (f < hp || f > 1.0 - hp) c = mix(c, rib(x, y, texelFetch(u_table, ivec2(f < hp ? 1023 : 0, 0), 0)), 0.5 - (f < hp ? f : 1.0 - f) * u_p);
  o = vec4(grain(c / 255.0, px), 1.0);
}`,
  focus: `${HEAD}${OUT}${GRAIN}uniform sampler2D u_l0, u_l1, u_l2, u_l3, u_l4, u_l5; uniform float u_at, u_reach, u_amt;
vec3 lv(int k, vec2 uv) { return k == 1 ? texture(u_l1, uv).rgb : k == 2 ? texture(u_l2, uv).rgb : k == 3 ? texture(u_l3, uv).rgb : k == 4 ? texture(u_l4, uv).rgb : texture(u_l5, uv).rgb; }
void main() {
  vec2 px = gl_FragCoord.xy, uv = px / u_size;
  float t = clamp(((px.y - 0.5) / u_size.y - u_at) / u_reach, 0.0, 1.0), L = t * t * (3.0 - 2.0 * t) * u_amt, f = L - float(min(4, int(L)));
  int i0 = min(4, int(L));
  vec3 a = i0 == 0 ? texelFetch(u_l0, ivec2(px), 0).rgb : lv(i0, uv), b = f > 0.0 ? lv(i0 + 1, uv) : a;
  o = vec4(grain(mix(a, b, f), px), 1.0);
}`,
  // paint: the fields r, g, b, light (one texture) and light² (another), from the grid, through Contrast and Light
  fields: `${HEAD}uniform sampler2D u_in; uniform float u_k, u_b; layout(location = 0) out vec4 o0; layout(location = 1) out vec4 o1;
void main() {
  vec3 c = floor(texelFetch(u_in, ivec2(gl_FragCoord.xy), 0).rgb * 255.0 + 0.5);
  c = clamp(floor((c - 128.0) * u_k + 128.0 + u_b + 0.5), 0.0, 255.0);
  float l = dot(c, vec3(0.2126, 0.7152, 0.0722)); o0 = vec4(c, l); o1 = vec4(l * l, 0.0, 0.0, 1.0);
}`,
  kuwahara: `${HEAD}${OUT}uniform sampler2D u_a, u_b; uniform float u_rr;
void main() {
  ivec2 s = ivec2(u_size) - 1; vec2 cell = floor(gl_FragCoord.xy); float wsum = 0.0; vec3 acc = vec3(0.0);
  for (int q = 0; q < 8; q++) {
    float an = float(q) * 0.78539816339;
    vec2 p = clamp(cell + vec2(cos(an), sin(an)) * u_rr, vec2(0.0), vec2(s));
    ivec2 a = ivec2(floor(p)), b = min(a + 1, s); vec2 f = p - vec2(a);
    vec4 A = mix(mix(texelFetch(u_a, a, 0), texelFetch(u_a, ivec2(b.x, a.y), 0), f.x), mix(texelFetch(u_a, ivec2(a.x, b.y), 0), texelFetch(u_a, b, 0), f.x), f.y);
    float B = mix(mix(texelFetch(u_b, a, 0).r, texelFetch(u_b, ivec2(b.x, a.y), 0).r, f.x), mix(texelFetch(u_b, ivec2(a.x, b.y), 0).r, texelFetch(u_b, b, 0).r, f.x), f.y);
    float vr = max(0.0, B - A.a * A.a) / 40.0, w = 1.0 / (1.0 + vr * vr * vr * vr);
    wsum += w; acc += A.rgb * w;
  }
  vec3 c = acc / wsum; o = vec4(c, dot(c, vec3(0.2126, 0.7152, 0.0722)) / 255.0);
}`,
  paint: `${HEAD}${OUT}${GRAIN}uniform sampler2D u_c, u_noise; uniform ivec2 u_grid; uniform float u_st;
vec4 cAt(vec2 q) { // bilinear on the grid, cell centres at +0.5, clamped
  ivec2 s = u_grid - 1; q = clamp(q - 0.5, vec2(0.0), vec2(s)); ivec2 a = ivec2(floor(q)), b = min(a + 1, s); vec2 f = q - vec2(a);
  return mix(mix(texelFetch(u_c, a, 0), texelFetch(u_c, ivec2(b.x, a.y), 0), f.x), mix(texelFetch(u_c, ivec2(a.x, b.y), 0), texelFetch(u_c, b, 0), f.x), f.y);
}
float nz(vec2 q) {
  vec2 i = floor(q), f = q - i, s = f * f * (3.0 - 2.0 * f); ivec2 a = ivec2(i) & 127, b = (ivec2(i) + 1) & 127;
  return mix(mix(texelFetch(u_noise, a, 0).r, texelFetch(u_noise, ivec2(b.x, a.y), 0).r, s.x), mix(texelFetch(u_noise, ivec2(a.x, b.y), 0).r, texelFetch(u_noise, b, 0).r, s.x), s.y);
}
void main() {
  vec2 px = gl_FragCoord.xy, g2 = vec2(u_grid), q = px * g2 / u_size; float x = px.x - 0.5, y = px.y - 0.5;
  float gx = cAt(q + vec2(1, 0)).a - cAt(q - vec2(1, 0)).a, gy = cAt(q + vec2(0, 1)).a - cAt(q - vec2(0, 1)).a, m = length(vec2(gx, gy));
  float ca = m > 0.0 ? -gy / m : 0.0, sa = m > 0.0 ? gx / m : 1.0;
  float nn = nz(vec2((x * ca + y * sa) / (u_size.y * 0.03), (-x * sa + y * ca) / (u_size.y * 0.004))) - 0.5;
  float hx = gx * 2.0 + nn * u_st * 0.25 * ca, hy = gy * 2.0 + nn * u_st * 0.25 * sa, lit = hx * -0.6 + hy * -0.75;
  vec3 c = cAt(q).rgb * (1.0 + lit * u_st * 1.6) + max(0.0, lit * u_st - 0.08) * 120.0;
  o = vec4(grain(clamp(floor(c + 0.5), 0.0, 255.0) / 255.0, px), 1.0);
}`,
  blend: `${HEAD}${OUT}uniform sampler2D u_under, u_layer; uniform float u_opacity;
void main() { ivec2 p = ivec2(gl_FragCoord.xy); o = vec4(mix(texelFetch(u_under, p, 0).rgb, texelFetch(u_layer, p, 0).rgb, u_opacity), 1.0); }`,
  // to the canvas: its rows run bottom to top
  present: `${HEAD}${OUT}uniform sampler2D u_in;
void main() { o = texelFetch(u_in, ivec2(gl_FragCoord.x, u_size.y - gl_FragCoord.y), 0); }`,
  // the blur bench: a Gaussian with a full kernel along one axis, and the two steps of a downsample/upsample pyramid
  gauss: `${HEAD}${OUT}uniform sampler2D u_in; uniform float u_sigma; uniform ivec2 u_dir;
void main() {
  ivec2 p = ivec2(gl_FragCoord.xy), s = ivec2(u_size) - 1; int r = int(ceil(u_sigma * 3.0)); vec4 acc = vec4(0.0); float sum = 0.0;
  for (int i = -r; i <= r; i++) { float w = exp(-float(i * i) / (2.0 * u_sigma * u_sigma)); acc += texelFetch(u_in, clamp(p + u_dir * i, ivec2(0), s), 0) * w; sum += w; }
  o = acc / sum;
}`,
  kdown: `${HEAD}${OUT}uniform sampler2D u_in; uniform vec2 u_inSize;
void main() {
  vec2 uv = gl_FragCoord.xy / u_size, h = 1.0 / u_inSize;
  o = (textureLod(u_in, uv, 0.0) * 4.0 + textureLod(u_in, uv - h, 0.0) + textureLod(u_in, uv + h, 0.0) + textureLod(u_in, uv + vec2(h.x, -h.y), 0.0) + textureLod(u_in, uv - vec2(h.x, -h.y), 0.0)) / 8.0;
}`,
  kup: `${HEAD}${OUT}uniform sampler2D u_in; uniform vec2 u_inSize;
void main() {
  vec2 uv = gl_FragCoord.xy / u_size, h = 0.5 / u_inSize;
  o = (textureLod(u_in, uv + vec2(-h.x * 2.0, 0.0), 0.0) + textureLod(u_in, uv + vec2(-h.x, h.y), 0.0) * 2.0 + textureLod(u_in, uv + vec2(0.0, h.y * 2.0), 0.0) + textureLod(u_in, uv + vec2(h.x, h.y), 0.0) * 2.0
     + textureLod(u_in, uv + vec2(h.x * 2.0, 0.0), 0.0) + textureLod(u_in, uv + vec2(h.x, -h.y), 0.0) * 2.0 + textureLod(u_in, uv + vec2(0.0, -h.y * 2.0), 0.0) + textureLod(u_in, uv + vec2(-h.x, -h.y), 0.0) * 2.0) / 12.0;
}`,
};
// the programs each effect needs, for the compile timings
export const EFFECT_PROGRAMS: Record<EffectId, string[]> = {
  halftone: ["down", "halftone"], dither: ["down", "dither"], glass: ["down", "glass"], focus: ["down", "box", "focus"], paint: ["down", "fields", "box", "kuwahara", "paint"],
};

export type GpuFacts = {
  renderer: string; vendor: string; maxTexture: number; maxRenderbuffer: number; maxViewport: number[];
  parallelCompile: boolean; floatTargets: "32f" | "16f" | "none"; floatLinear: boolean; timerQuery: boolean;
};
export type CompileTiming = { program: string; ms: number }[];

export class GpuEngine {
  readonly gl: Gl;
  private programs = new Map<string, Program>();
  private vao: WebGLVertexArrayObject;
  private pool: Tex[] = [];
  private source: Tex | null = null;
  private noise: Tex;
  private table: Tex | null = null;
  private floatFmt: Format;
  private px = new Uint8Array(4);
  last: Tex | null = null;

  constructor(readonly canvas: HTMLCanvasElement | OffscreenCanvas) {
    const gl = canvas.getContext("webgl2", { antialias: false, alpha: false, depth: false, stencil: false, premultipliedAlpha: false, preserveDrawingBuffer: false, powerPreference: "high-performance" }) as Gl | null;
    if (!gl) throw new Error("WebGL2 is not available");
    this.gl = gl;
    const float32 = !!gl.getExtension("EXT_color_buffer_float"), half = float32 || !!gl.getExtension("EXT_color_buffer_half_float");
    this.floatFmt = float32 ? "rgba32f" : half ? "rgba16f" : "rgba8";
    while (this.floatFmt !== "rgba8") { // a format the extension names can still be refused as a target
      const t = this.target(4, 4, this.floatFmt);
      gl.bindFramebuffer(gl.FRAMEBUFFER, t.fb);
      const ok = gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE;
      gl.deleteTexture(t.tex); gl.deleteFramebuffer(t.fb);
      if (ok) break;
      this.floatFmt = this.floatFmt === "rgba32f" ? "rgba16f" : "rgba8";
    }
    gl.getExtension("OES_texture_float_linear");
    this.vao = gl.createVertexArray()!;
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    gl.pixelStorei(gl.PACK_ALIGNMENT, 1);
    this.noise = this.upload(128, 128, "r32f", NOISE);
  }

  facts(): GpuFacts {
    const gl = this.gl, info = gl.getExtension("WEBGL_debug_renderer_info");
    return {
      renderer: String(info ? gl.getParameter(info.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER)),
      vendor: String(info ? gl.getParameter(info.UNMASKED_VENDOR_WEBGL) : gl.getParameter(gl.VENDOR)),
      maxTexture: gl.getParameter(gl.MAX_TEXTURE_SIZE), maxRenderbuffer: gl.getParameter(gl.MAX_RENDERBUFFER_SIZE), maxViewport: Array.from(gl.getParameter(gl.MAX_VIEWPORT_DIMS) as Int32Array),
      parallelCompile: !!gl.getExtension("KHR_parallel_shader_compile"),
      floatTargets: this.floatFmt === "rgba32f" ? "32f" : this.floatFmt === "rgba16f" ? "16f" : "none",
      floatLinear: !!gl.getExtension("OES_texture_float_linear"), timerQuery: !!gl.getExtension("EXT_disjoint_timer_query_webgl2"),
    };
  }

  // ------------------------------------------------------------ programs

  private shader(type: number, source: string) {
    const gl = this.gl, s = gl.createShader(type)!;
    gl.shaderSource(s, source);
    gl.compileShader(s);
    return s;
  }
  private start(name: string, nonce = "") {
    const gl = this.gl, prog = gl.createProgram()!;
    gl.attachShader(prog, this.shader(gl.VERTEX_SHADER, VS + nonce));
    gl.attachShader(prog, this.shader(gl.FRAGMENT_SHADER, FS[name] + nonce));
    gl.linkProgram(prog);
    return prog;
  }
  private finish(name: string, prog: WebGLProgram): Program {
    const gl = this.gl;
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
      const shaders = gl.getAttachedShaders(prog) ?? [];
      throw new Error(`${name}: ${gl.getProgramInfoLog(prog)} ${shaders.map((s) => gl.getShaderInfoLog(s)).join(" ")}`);
    }
    const uniforms = new Map<string, Uniform>(), units = new Map<string, number>();
    for (let i = 0, n = gl.getProgramParameter(prog, gl.ACTIVE_UNIFORMS); i < n; i++) {
      const u = gl.getActiveUniform(prog, i)!, key = u.name.replace(/\[0\]$/, "");
      uniforms.set(key, { loc: gl.getUniformLocation(prog, u.name)!, type: u.type, size: u.size });
      if (u.type === gl.SAMPLER_2D) units.set(key, units.size);
    }
    return { prog, uniforms, units };
  }

  /** Compiles every program, one at a time, waiting for each: the time the page would be blocked per program. */
  compileEach(nonce: string): CompileTiming {
    const out: CompileTiming = [];
    for (const name of Object.keys(FS)) {
      const t0 = performance.now(), prog = this.start(name, `\n// ${nonce}`);
      this.programs.set(name, this.finish(name, prog));
      out.push({ program: name, ms: performance.now() - t0 });
    }
    return out;
  }

  /** Compiles every program at once without waiting (KHR_parallel_shader_compile): wall time and time blocked. */
  async compileParallel(nonce: string): Promise<{ wallMs: number; blockedMs: number; parallel: boolean }> {
    const gl = this.gl, ext = gl.getExtension("KHR_parallel_shader_compile"), t0 = performance.now();
    let blocked = 0, b0 = performance.now();
    const started = Object.keys(FS).map((name) => [name, this.start(name, `\n// ${nonce}`)] as const);
    blocked += performance.now() - b0;
    if (ext) {
      for (;;) {
        b0 = performance.now();
        const done = started.every(([, prog]) => gl.getProgramParameter(prog, ext.COMPLETION_STATUS_KHR));
        blocked += performance.now() - b0;
        if (done) break;
        await new Promise((r) => setTimeout(r, 4));
      }
    }
    b0 = performance.now();
    for (const [name, prog] of started) this.programs.set(name, this.finish(name, prog));
    blocked += performance.now() - b0;
    return { wallMs: performance.now() - t0, blockedMs: blocked, parallel: !!ext };
  }

  // ------------------------------------------------------------ textures

  private upload(w: number, h: number, fmt: "r32f" | "r8" | "rgba32f", data: ArrayBufferView): Tex {
    const gl = this.gl, tex = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D, tex);
    const [internal, format, type] = fmt === "r32f" ? [gl.R32F, gl.RED, gl.FLOAT] : fmt === "r8" ? [gl.R8, gl.RED, gl.UNSIGNED_BYTE] : [gl.RGBA32F, gl.RGBA, gl.FLOAT];
    gl.texImage2D(gl.TEXTURE_2D, 0, internal, w, h, 0, format, type, data);
    this.params(gl.NEAREST, false);
    return { tex, w, h, fmt: "rgba32f", levels: 1, fb: null };
  }
  private params(filter: number, mips: boolean) {
    const gl = this.gl;
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, mips ? gl.LINEAR_MIPMAP_LINEAR : filter);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, filter);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  }
  /** A render target from the pool (mips: room for a full chain, so it can be shrunk from). */
  private target(w: number, h: number, fmt: Format, mips = false): Tex {
    const levels = mips ? Math.floor(Math.log2(Math.max(w, h))) + 1 : 1;
    const i = this.pool.findIndex((t) => t.w === w && t.h === h && t.fmt === fmt && t.levels === levels);
    if (i >= 0) return this.pool.splice(i, 1)[0];
    const gl = this.gl, tex = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texStorage2D(gl.TEXTURE_2D, levels, fmt === "rgba8" ? gl.RGBA8 : fmt === "rgba16f" ? gl.RGBA16F : gl.RGBA32F, w, h);
    this.params(fmt === "rgba32f" ? gl.NEAREST : gl.LINEAR, mips);
    const fb = gl.createFramebuffer()!;
    gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
    return { tex, w, h, fmt, levels, fb };
  }
  private release(...t: (Tex | null)[]) {
    for (const x of t) if (x && x !== this.source && x !== this.last && !this.pool.includes(x)) this.pool.push(x);
    while (this.pool.length > 24) { // sizes change while a slider moves: keep the newest, free the rest
      const old = this.pool.shift()!;
      this.gl.deleteTexture(old.tex);
      if (old.fb) this.gl.deleteFramebuffer(old.fb);
    }
  }

  /** The picture to work on (RGBA bytes, rows from the top), with a full mip chain. */
  setSource(data: Uint8Array | Uint8ClampedArray | ImageBitmap, w: number, h: number): number {
    const gl = this.gl, t0 = performance.now();
    if (this.source) { gl.deleteTexture(this.source.tex); gl.deleteFramebuffer(this.source.fb); }
    this.source = this.target(w, h, "rgba8", true);
    gl.bindTexture(gl.TEXTURE_2D, this.source.tex);
    if (data instanceof ImageBitmap) gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, gl.RGBA, gl.UNSIGNED_BYTE, data);
    else gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(data.buffer, data.byteOffset, data.byteLength));
    gl.generateMipmap(gl.TEXTURE_2D);
    return performance.now() - t0;
  }

  // ------------------------------------------------------------ passes

  private pass(name: string, out: Tex | null, values: Record<string, Value>, w = out?.w ?? 0, h = out?.h ?? 0) {
    const gl = this.gl, p = this.programs.get(name);
    if (!p) throw new Error(`program ${name} is not compiled`);
    gl.bindFramebuffer(gl.FRAMEBUFFER, out ? out.fb : null);
    gl.viewport(0, 0, w, h);
    gl.useProgram(p.prog);
    gl.bindVertexArray(this.vao);
    const all: Record<string, Value> = { u_size: [w, h], ...values };
    for (const [key, value] of Object.entries(all)) {
      const u = p.uniforms.get(key);
      if (!u) continue;
      if (typeof value === "object" && "tex" in value) {
        const unit = p.units.get(key)!;
        gl.activeTexture(gl.TEXTURE0 + unit);
        gl.bindTexture(gl.TEXTURE_2D, value.tex);
        gl.uniform1i(u.loc, unit);
        continue;
      }
      const v = typeof value === "number" ? [value] : Array.from(value as ArrayLike<number>);
      switch (u.type) {
        case gl.FLOAT: gl.uniform1f(u.loc, v[0]); break;
        case gl.FLOAT_VEC2: gl.uniform2fv(u.loc, v); break;
        case gl.FLOAT_VEC3: gl.uniform3fv(u.loc, v); break;
        case gl.INT: gl.uniform1i(u.loc, v[0]); break;
        case gl.INT_VEC2: gl.uniform2iv(u.loc, v); break;
      }
    }
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }

  /** The grid Halftone and Dither sample the source to, read back (to compare with the CPU's). */
  sampleGrid(cols: number, rows: number): Uint8ClampedArray {
    const g = this.shrinkTo(this.source!, cols, rows), grid = this.readGrid(g);
    this.release(g);
    return grid;
  }

  /** A smaller copy of a picture, from its mip chain. */
  private shrinkTo(input: Tex, w: number, h: number, fmt: Format = "rgba8"): Tex {
    const out = this.target(w, h, fmt);
    this.pass("down", out, { u_in: input, u_inSize: [input.w, input.h] });
    return out;
  }
  private boxBlur(t: Tex, r: number, times: number): Tex {
    let a = t;
    for (let k = 0; k < times; k++) for (const dir of [[1, 0], [0, 1]]) {
      const b = this.target(a.w, a.h, a.fmt);
      this.pass("box", b, { u_in: a, u_r: r, u_dir: dir });
      if (a !== t) this.release(a);
      a = b;
    }
    return a;
  }
  private readGrid(t: Tex): Uint8ClampedArray {
    const gl = this.gl, out = new Uint8ClampedArray(t.w * t.h * 4);
    gl.bindFramebuffer(gl.FRAMEBUFFER, t.fb);
    gl.readPixels(0, 0, t.w, t.h, gl.RGBA, gl.UNSIGNED_BYTE, out);
    return out;
  }

  /** One effect on `input` (which has its mip chain), drawn into a new target. CPU time is spent here. */
  private effect(effect: EffectId, input: Tex, s: Settings, seed: number): Tex {
    const gl = this.gl, W = input.w, H = input.h, out = this.target(W, H, "rgba8", true), common = { u_grain: Number(s.grain), u_seed: seed };
    if (effect === "halftone" || effect === "dither") {
      const { cols, rows } = gridSize(effect, W, H, s), g = this.shrinkTo(input, cols, rows), grid = this.readGrid(g);
      this.release(g);
      const p = prepareGrid(effect, grid, W, H, s, seed);
      if (effect === "halftone") {
        const radius = this.upload(p.n.ni, p.n.nj, "r32f", p.a.radius);
        this.pass("halftone", out, { ...common, u_radius: radius, u_cell: p.n.cell, u_angle: p.n.angle, u_n: [p.n.ni, p.n.nj], u_ij0: [p.n.i0, p.n.j0], u_ink: Array.from(p.a.ink), u_paper: Array.from(p.a.paper) });
        gl.deleteTexture(radius.tex);
      } else {
        const idx = this.upload(cols, rows, "r8", p.a.idx), tones = new Float32Array(15);
        tones.set(p.a.tones as Float32Array);
        this.pass("dither", out, { ...common, u_idx: idx, u_grid: [cols, rows], u_tones: tones });
        gl.deleteTexture(idx.tex);
      }
    } else if (effect === "glass") {
      const p = W / Number(s.ribs), frost = Number(s.frost), q = Math.max(2, p * (0.03 + 0.3 * frost));
      const small = this.shrinkTo(input, Math.ceil(W / q), Math.ceil(H / q)), t = reededTables(s, H, p);
      if (this.table) gl.deleteTexture(this.table.tex);
      this.table = this.upload(1024, 1, "rgba32f", t);
      const al = frost > 0 ? (() => { const x = Math.min(1, Math.max(0, frost / 0.35)); return x * x * (3 - 2 * x); })() : 0;
      this.pass("glass", out, { ...common, u_src: input, u_small: small, u_table: this.table, u_p: p, u_o0: W / 2 - p / 2, u_al: al, u_k: Number(s.contrast), u_b: Number(s.bright) * 255 });
      this.release(small);
    } else if (effect === "focus") {
      const half = this.floatFmt === "rgba8" ? "rgba8" : "rgba16f", lv: Tex[] = [];
      for (let k = 1; k < 6; k++) {
        const q = 2 ** k * Math.max(1, H / 1400), w = Math.max(2, Math.round(W / q / 1.2)), h = Math.max(2, Math.round(H / q / 1.2));
        const d = this.shrinkTo(input, w, h, half);
        lv.push(this.boxBlur(d, Math.max(1, Math.round(1 + k * 0.5)), 3));
        this.release(d);
      }
      this.pass("focus", out, { ...common, u_l0: input, u_l1: lv[0], u_l2: lv[1], u_l3: lv[2], u_l4: lv[3], u_l5: lv[4], u_at: Number(s.at), u_reach: Math.max(0.05, Number(s.reach)), u_amt: Number(s.amount) * 5 });
      this.release(...lv);
    } else {
      const brush = Number(s.brush), rows = Math.max(160, Math.min(H, Math.round(H / (1 + brush * 1.3)))), cols = Math.max(4, Math.round((W * rows) / H));
      const R = Math.max(2, Math.round((3 + brush * 10) * Math.min(1, rows / 700) ** 0.3 * (rows / 600))), rb = Math.max(1, Math.round(R * 0.45));
      const grid = this.shrinkTo(input, cols, rows), A = this.target(cols, rows, this.floatFmt), B = this.target(cols, rows, this.floatFmt);
      gl.bindFramebuffer(gl.FRAMEBUFFER, A.fb);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT1, gl.TEXTURE_2D, B.tex, 0);
      gl.drawBuffers([gl.COLOR_ATTACHMENT0, gl.COLOR_ATTACHMENT1]);
      this.pass("fields", A, { u_in: grid, u_k: Number(s.contrast), u_b: Number(s.bright) * 255 });
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT1, gl.TEXTURE_2D, null, 0);
      gl.drawBuffers([gl.COLOR_ATTACHMENT0]);
      const Ab = this.boxBlur(A, rb, 3), Bb = this.boxBlur(B, rb, 3), C = this.target(cols, rows, this.floatFmt);
      this.pass("kuwahara", C, { u_a: Ab, u_b: Bb, u_rr: R * 0.75 });
      this.pass("paint", out, { ...common, u_c: C, u_noise: this.noise, u_grid: [cols, rows], u_st: Number(s.strokes) });
      this.release(grid, A, B, Ab, Bb, C);
    }
    gl.bindTexture(gl.TEXTURE_2D, out.tex);
    gl.generateMipmap(gl.TEXTURE_2D); // the next layer shrinks from it
    return out;
  }

  /** The layers, each laid over the one under it at `opacity`. Returns the CPU time spent issuing them. */
  run(layers: EffectId[], settings: Settings[], opacity: number, seed = 7): number {
    if (!this.source) throw new Error("no source");
    const t0 = performance.now();
    let under = this.source;
    for (let i = 0; i < layers.length; i++) {
      const fx = this.effect(layers[i], under, settings[i], seed);
      let next = fx;
      if (opacity < 1) {
        next = this.target(fx.w, fx.h, "rgba8", true);
        this.pass("blend", next, { u_under: under, u_layer: fx, u_opacity: opacity });
        this.gl.bindTexture(this.gl.TEXTURE_2D, next.tex);
        this.gl.generateMipmap(this.gl.TEXTURE_2D);
        this.release(fx);
      }
      if (under !== this.source) this.release(under);
      under = next;
    }
    const old = this.last;
    this.last = under;
    this.release(old);
    return performance.now() - t0;
  }

  /** Waits for the GPU: reads one pixel of the last result. */
  sync(): number {
    const gl = this.gl, t0 = performance.now();
    gl.bindFramebuffer(gl.FRAMEBUFFER, (this.last ?? this.source)!.fb);
    gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, this.px);
    return performance.now() - t0;
  }

  /** The last result as RGBA bytes, rows from the top (what an export needs). */
  readback(): { ms: number; data: Uint8ClampedArray } {
    const t = this.last!, t0 = performance.now(), data = this.readGrid(t);
    return { ms: performance.now() - t0, data };
  }

  /** Draws the last result on the canvas (sized to it). */
  present(): number {
    const t = this.last!, t0 = performance.now();
    if (this.canvas.width !== t.w || this.canvas.height !== t.h) { this.canvas.width = t.w; this.canvas.height = t.h; }
    this.pass("present", null, { u_in: t }, t.w, t.h);
    return performance.now() - t0;
  }

  // ------------------------------------------------------------ the blur bench

  /** Blurs the source: a Gaussian with a full kernel, or a pyramid (down and up `levels` times). */
  blur(kind: "gauss" | "pyramid", sigma: number): void {
    const src = this.source!;
    let result: Tex;
    if (kind === "gauss") {
      const a = this.target(src.w, src.h, "rgba8", true), b = this.target(src.w, src.h, "rgba8", true);
      this.pass("gauss", a, { u_in: src, u_sigma: sigma, u_dir: [1, 0] });
      this.pass("gauss", b, { u_in: a, u_sigma: sigma, u_dir: [0, 1] });
      this.release(a);
      result = b;
    } else {
      // each level down and up again roughly doubles the spread: levels ≈ log2(σ) + 1
      const levels = Math.max(1, Math.round(Math.log2(sigma) + 0.5)), down: Tex[] = [src];
      for (let i = 0; i < levels; i++) {
        const p = down[down.length - 1], t = this.target(Math.max(1, p.w >> 1), Math.max(1, p.h >> 1), "rgba8");
        this.pass("kdown", t, { u_in: p, u_inSize: [p.w, p.h] });
        down.push(t);
      }
      let up = down[down.length - 1];
      for (let i = down.length - 2; i >= 0; i--) {
        const t = this.target(down[i].w, down[i].h, "rgba8", i === 0);
        this.pass("kup", t, { u_in: up, u_inSize: [up.w, up.h] });
        if (up !== src) this.release(up);
        up = t;
      }
      this.release(...down.slice(1, -1));
      result = up;
    }
    const old = this.last;
    this.last = result;
    this.release(old);
  }

  /** A plain picture of w × h as the source, made on the GPU (no copy of it in memory): for the size probe. */
  setBlankSource(w: number, h: number) {
    const gl = this.gl;
    if (this.source) { gl.deleteTexture(this.source.tex); gl.deleteFramebuffer(this.source.fb); this.source = null; }
    this.source = this.target(w, h, "rgba8", true);
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.source.fb);
    gl.clearColor(0.78, 0.39, 0.2, 1);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.bindTexture(gl.TEXTURE_2D, this.source.tex);
    gl.generateMipmap(gl.TEXTURE_2D);
  }

  /** Whether w × h fits: the source, then the effect's whole working set, drawn and read back without an error. */
  fits(w: number, h: number, effect: EffectId, s: Settings): { ok: boolean; error: string } {
    const gl = this.gl;
    try {
      while (gl.getError() !== gl.NO_ERROR) { /* clear old errors */ }
      this.setBlankSource(w, h);
      this.run([effect], [s], 1);
      gl.bindFramebuffer(gl.FRAMEBUFFER, this.last!.fb);
      gl.readPixels(w >> 1, h >> 1, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, this.px);
      const err = gl.getError();
      if (gl.isContextLost()) return { ok: false, error: "context lost" };
      if (err !== gl.NO_ERROR) return { ok: false, error: err === gl.OUT_OF_MEMORY ? "out of memory" : `GL error ${err}` };
      return this.px[3] === 255 ? { ok: true, error: "" } : { ok: false, error: "nothing drawn" };
    } catch (error) {
      return { ok: false, error: String(error) };
    } finally {
      this.dropAll();
    }
  }

  /** Frees every texture but the noise and the programs. */
  dropAll() {
    const gl = this.gl;
    for (const t of [...this.pool, this.source, this.last, this.table]) if (t) { gl.deleteTexture(t.tex); if (t.fb) gl.deleteFramebuffer(t.fb); }
    this.pool = []; this.source = null; this.last = null; this.table = null;
  }

  dispose() {
    const gl = this.gl;
    for (const t of [...this.pool, this.source, this.last, this.table, this.noise]) if (t) { gl.deleteTexture(t.tex); if (t.fb) gl.deleteFramebuffer(t.fb); }
    for (const p of this.programs.values()) gl.deleteProgram(p.prog);
    gl.getExtension("WEBGL_lose_context")?.loseContext();
  }
}

export { hash, rgbOf };
