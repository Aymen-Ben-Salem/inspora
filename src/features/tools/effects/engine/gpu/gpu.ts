import { NOISE_SIDE, noiseLattice } from "../random";
import { HEAD, VERTEX } from "./glsl";

// The engine's GPU: one WebGL2 context on the worker's OffscreenCanvas (ADR 0001). Effects draw through this and
// nothing else: programs from a fragment shader's body, targets from a pool bounded by memory, passes over a whole
// target, small reads back for the CPU's serial work. Pictures are stored top row first; see glsl.ts.

export type Format = "rgba8" | "rgba16f" | "rgba32f" | "r32f" | "r16f" | "r8" | "rg8";

/** A texture with a framebuffer to draw into it. */
export interface Surface {
  readonly tex: WebGLTexture;
  readonly width: number;
  readonly height: number;
  readonly format: Format;
  readonly bytes: number;
  /** Its mip levels match its pixels (sampling a smaller grid from it reads them). */
  mipped: boolean;
  fb: WebGLFramebuffer | null;
}

export type Program = { readonly prog: WebGLProgram; readonly uniforms: Map<string, { loc: WebGLUniformLocation; type: number; size: number }>; readonly units: Map<string, number> };
export type UniformValue = number | boolean | readonly number[] | Float32Array | Int32Array | Surface;
export type Uniforms = Readonly<Record<string, UniformValue>>;

type FormatInfo = { internal: number; format: number; type: number; bytes: number; float: boolean };
/** A multisampled colour and stencil buffer coverage() and paint() fill shapes in, `bytes` of GPU memory: one channel or, for paint(), four. */
type Fill = { readonly width: number; readonly height: number; readonly rgba: boolean; readonly colour: WebGLRenderbuffer; readonly stencil: WebGLRenderbuffer; readonly fb: WebGLFramebuffer; bytes: number };

export type GpuFacts = {
  renderer: string;
  maxTexture: number;
  maxRenderbuffer: number;
  maxViewport: [number, number];
  /** The float target it draws into where precision matters: 32-bit, else 16-bit, else none. */
  floatTargets: "32f" | "16f" | "none";
  parallelCompile: boolean;
};

/** The pixels one draw covers at most: past it, a pass is drawn in strips of rows (draw). */
const STRIP_PIXELS = 4_000_000;

/** The tags kept() remembers per anchor, the last used: a tone drag tags a kept grid's surfaces anew at every step. */
const KEPT_TAGS = 32;

export class GpuError extends Error {}

const POLY_VERTEX = `#version 300 es
in vec2 a_pos;
uniform vec2 u_size;
void main() { gl_Position = vec4(a_pos / u_size * 2.0 - 1.0, 0.0, 1.0); }`;
const POLY_FRAGMENT = `#version 300 es
precision mediump float;
out vec4 o_col;
void main() { o_col = vec4(1.0); }`;
// Polygons each in its own colour, for paint().
const PAINT_VERTEX = `#version 300 es
in vec2 a_pos;
in vec3 a_rgb;
uniform vec2 u_size;
uniform float u_top; // the first row of the band being filled
out vec3 v_rgb;
void main() { v_rgb = a_rgb; gl_Position = vec4((a_pos - vec2(0.0, u_top)) / u_size * 2.0 - 1.0, 0.0, 1.0); }`;
const PAINT_FRAGMENT = `#version 300 es
precision mediump float;
in vec3 v_rgb;
out vec4 o_col;
void main() { o_col = vec4(v_rgb, 1.0); }`;

// Marks laid over a surface: a quad round the pixels each one touches, a pixel taking the share of it the mark covers.
// Kind 0, specks: squares, one under a pixel putting a faint pixel down; 1, rectangles; 2, strokes with round caps;
// 3, sprites: a cell of an atlas drawn into a rectangle, read between its texels. One draw may mix them, a kind a mark.
const MARK_VERTEX = `#version 300 es
in vec2 a_corner;
in vec4 a_shape; // specks, rectangles and sprites: centre x, y, width, height; strokes: the two ends
in vec2 a_line;  // the stroke's width or the sprite's cell, the mark's opacity
in vec3 a_rgb;
in float a_kind;
uniform vec2 u_size;
out vec4 v_shape;
out vec2 v_line;
out vec3 v_rgb;
flat out int v_kind;
void main() {
  int kind = int(a_kind + 0.5);
  vec2 lo, hi;
  if (kind == 2) {
    // a quad along the stroke, r past its line and its ends: every pixel it can touch has its centre inside (a box
    // round a long diagonal stroke would run the fragment shader over the whole box)
    float r = a_line.x * 0.5 + 1.0, l = length(a_shape.zw - a_shape.xy);
    vec2 t = l > 1e-6 ? (a_shape.zw - a_shape.xy) / l : vec2(1.0, 0.0), n = vec2(-t.y, t.x);
    vec2 p = mix(a_shape.xy - t * r, a_shape.zw + t * r, a_corner.x) + n * r * (a_corner.y * 2.0 - 1.0);
    v_shape = a_shape;
    v_line = a_line;
    v_rgb = a_rgb;
    v_kind = kind;
    gl_Position = vec4(p / u_size * 2.0 - 1.0, 0.0, 1.0);
    return;
  } else {
    lo = floor(a_shape.xy - a_shape.zw * 0.5);
    hi = ceil(a_shape.xy + a_shape.zw * 0.5);
  }
  v_shape = a_shape;
  v_line = a_line;
  v_rgb = a_rgb;
  v_kind = kind;
  gl_Position = vec4(mix(lo, hi, a_corner) / u_size * 2.0 - 1.0, 0.0, 1.0);
}`;
const MARK_FRAGMENT = `#version 300 es
precision highp float;
precision highp int;
in vec4 v_shape;
in vec2 v_line;
in vec3 v_rgb;
flat in int v_kind;
uniform sampler2D u_atlas;
uniform vec2 u_cell;  // an atlas cell's size, texels
uniform int u_per;    // cells to a row of the atlas
out vec4 o_col;
void main() {
  vec2 px = floor(gl_FragCoord.xy);
  float cover;
  if (v_kind == 3) {
    vec2 uv = (px + 0.5 - (v_shape.xy - v_shape.zw * 0.5)) / v_shape.zw;
    int i = int(v_line.x + 0.5);
    vec4 t = texture(u_atlas, (vec2(i % u_per, i / u_per) * u_cell + uv * u_cell) / vec2(textureSize(u_atlas, 0)));
    float inside = step(0.0, uv.x) * step(0.0, uv.y) * step(uv.x, 1.0) * step(uv.y, 1.0);
    o_col = vec4(t.rgb * v_rgb / 255.0, v_line.y * t.a * inside);
    return;
  }
  if (v_kind == 2) {
    vec2 a = v_shape.xy, ab = v_shape.zw - a, p = px + 0.5 - a;
    float d = length(p - ab * clamp(dot(p, ab) / max(dot(ab, ab), 1e-9), 0.0, 1.0)), w = v_line.x;
    cover = clamp(max(w * 0.5, 0.5) + 0.5 - d, 0.0, 1.0) * min(1.0, w); // a stroke under a pixel wide is a fainter one a pixel wide
  } else {
    vec2 h = v_shape.zw * 0.5, thin = v_kind == 0 ? max(1.0 - v_shape.zw, 0.0) : vec2(0.0); // a speck under a pixel is a faint pixel
    vec2 c = clamp(min(px + 1.0, v_shape.xy + h) - max(px, v_shape.xy - h) + thin, 0.0, 1.0);
    cover = c.x * c.y * (v_kind == 0 ? min(1.0, v_shape.z * v_shape.w) : 1.0);
  }
  o_col = vec4(v_rgb / 255.0, v_line.y * cover);
}`;

/** The most pixels paint() fills at once: a larger picture is filled in bands of rows. */
const PAINT_BAND = 1 << 22;

/** How many fill buffers are kept for the next fill of their size: Iron filings fills at three sizes a render. */
const KEPT_FILLS = 3;
/** The most a fill buffer may take, in bytes, before it takes fewer samples. */
const FILL_BUDGET = 320 * 2 ** 20;

/** The kinds of mark gpu.marks lays, and the number each goes by when one draw mixes them. */
export const MARK_KINDS = { specks: 0, rects: 1, strokes: 2, sprites: 3 } as const;
export type MarkKind = keyof typeof MARK_KINDS;

const isSurface = (v: UniformValue): v is Surface => typeof v === "object" && v !== null && "tex" in v;

export class Gpu {
  readonly gl: WebGL2RenderingContext;
  readonly facts: GpuFacts;
  /** The best float format this device can draw into: 32-bit, else 16-bit, else bytes. */
  readonly float: "rgba32f" | "rgba16f" | "rgba8";
  /** `float` in one channel, for a field that needs no more: a quarter of the memory and of the reading. */
  readonly floatOne: Format;
  readonly noise: Surface;
  private readonly formats: Record<Format, FormatInfo>;
  private readonly programs = new Map<string, Program>();
  private readonly compiling = new Map<string, WebGLProgram>();
  private readonly spare = new Map<string, Surface[]>();
  /** Multisampled buffers coverage() and paint() fill, kept for their next call at their size: the last KEPT_FILLS, in the spare budget. */
  private fills: Fill[] = [];
  /** The stencil format coverage() fills with, found at its first call: some drivers want depth with their stencil. */
  private stencilFormat: number | null = null;
  private spareBytes = 0;
  private lentCount = 0;
  /** What each surface from kept() still holds, until it is lent as a plain target or drawn into. */
  private readonly holds = new WeakMap<Surface, { anchor: WeakRef<object>; tag: string; back: number }>();
  /** Counts the surfaces given back that hold kept work: `back` in `holds`, the later the larger. */
  private givenBack = 0;
  /** The surfaces kept() made, by their anchor and tag: the last KEPT_TAGS tags an anchor. */
  private readonly keptOn = new WeakMap<object, Map<string, Surface>>();
  private readonly vao: WebGLVertexArrayObject;
  private readonly parallel: { COMPLETION_STATUS_KHR: number } | null;

  constructor(gl: WebGL2RenderingContext, private readonly spareBudget: number) {
    this.gl = gl;
    const f32 = !!gl.getExtension("EXT_color_buffer_float");
    const f16 = f32 || !!gl.getExtension("EXT_color_buffer_half_float");
    gl.getExtension("OES_texture_float_linear");
    this.parallel = gl.getExtension("KHR_parallel_shader_compile");
    this.formats = {
      rgba8: { internal: gl.RGBA8, format: gl.RGBA, type: gl.UNSIGNED_BYTE, bytes: 4, float: false },
      rgba16f: { internal: gl.RGBA16F, format: gl.RGBA, type: gl.HALF_FLOAT, bytes: 8, float: true },
      rgba32f: { internal: gl.RGBA32F, format: gl.RGBA, type: gl.FLOAT, bytes: 16, float: true },
      r32f: { internal: gl.R32F, format: gl.RED, type: gl.FLOAT, bytes: 4, float: true },
      r16f: { internal: gl.R16F, format: gl.RED, type: gl.HALF_FLOAT, bytes: 2, float: true },
      r8: { internal: gl.R8, format: gl.RED, type: gl.UNSIGNED_BYTE, bytes: 1, float: false },
      rg8: { internal: gl.RG8, format: gl.RG, type: gl.UNSIGNED_BYTE, bytes: 2, float: false },
    };
    this.vao = gl.createVertexArray()!;
    gl.bindVertexArray(this.vao);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    gl.pixelStorei(gl.PACK_ALIGNMENT, 1);
    gl.disable(gl.BLEND);
    gl.disable(gl.DEPTH_TEST);
    // a format the extensions name can still be refused as a target: try one
    let float: Gpu["float"] = f32 ? "rgba32f" : f16 ? "rgba16f" : "rgba8";
    while (float !== "rgba8" && !this.renderable(float)) float = float === "rgba32f" ? "rgba16f" : "rgba8";
    this.float = float;
    const one = ({ rgba32f: "r32f", rgba16f: "r16f", rgba8: "r8" } as const)[float];
    this.floatOne = this.renderable(one) ? one : float;
    const viewport = gl.getParameter(gl.MAX_VIEWPORT_DIMS) as Int32Array;
    const info = gl.getExtension("WEBGL_debug_renderer_info");
    this.facts = {
      renderer: String(info ? gl.getParameter(info.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER)),
      maxTexture: gl.getParameter(gl.MAX_TEXTURE_SIZE),
      maxRenderbuffer: gl.getParameter(gl.MAX_RENDERBUFFER_SIZE),
      maxViewport: [viewport[0], viewport[1]],
      floatTargets: float === "rgba32f" ? "32f" : float === "rgba16f" ? "16f" : "none",
      parallelCompile: !!this.parallel,
    };
    this.noise = this.upload(NOISE_SIDE, NOISE_SIDE, "r32f", noiseLattice());
  }

  private renderable(format: Format) {
    const s = this.create(4, 4, format);
    const ok = this.bind(s) === this.gl.FRAMEBUFFER_COMPLETE;
    this.destroy(s);
    return ok;
  }

  // ------------------------------------------------------------ programs

  private start(fragment: string): WebGLProgram {
    const gl = this.gl, prog = gl.createProgram()!;
    for (const [type, source] of [[gl.VERTEX_SHADER, VERTEX], [gl.FRAGMENT_SHADER, HEAD + fragment]] as const) {
      const shader = gl.createShader(type)!;
      gl.shaderSource(shader, source);
      gl.compileShader(shader);
      gl.attachShader(prog, shader);
    }
    gl.linkProgram(prog);
    return prog;
  }

  private finish(fragment: string, prog: WebGLProgram): Program {
    const gl = this.gl;
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
      const logs = (gl.getAttachedShaders(prog) ?? []).map((s) => gl.getShaderInfoLog(s)).filter(Boolean);
      throw new GpuError(`A GPU program failed to build: ${gl.getProgramInfoLog(prog)} ${logs.join(" ")}`.trim());
    }
    for (const shader of gl.getAttachedShaders(prog) ?? []) gl.deleteShader(shader);
    const uniforms: Program["uniforms"] = new Map(), units = new Map<string, number>();
    for (let i = 0, n = gl.getProgramParameter(prog, gl.ACTIVE_UNIFORMS); i < n; i++) {
      const u = gl.getActiveUniform(prog, i)!, name = u.name.replace(/\[0\]$/, "");
      uniforms.set(name, { loc: gl.getUniformLocation(prog, u.name)!, type: u.type, size: u.size });
      if (u.type === gl.SAMPLER_2D) units.set(name, units.size);
    }
    const program = { prog, uniforms, units };
    this.programs.set(fragment, program);
    return program;
  }

  /** The program for a fragment shader's body (after HEAD), built once and kept. */
  program(fragment: string): Program {
    const ready = this.programs.get(fragment);
    if (ready) return ready;
    const started = this.compiling.get(fragment);
    this.compiling.delete(fragment);
    return this.finish(fragment, started ?? this.start(fragment));
  }

  /**
   * Starts building programs ahead of their first use, all at once; with KHR_parallel_shader_compile the driver
   * builds them on its own threads and this waits without blocking. Firefox has no such extension: there it builds
   * them one by one, in the worker, never on the page.
   */
  async prepare(fragments: readonly string[]): Promise<void> {
    const todo = fragments.filter((f) => !this.programs.has(f) && !this.compiling.has(f));
    for (const f of todo) this.compiling.set(f, this.start(f));
    if (this.parallel) {
      const status = this.parallel.COMPLETION_STATUS_KHR;
      const built = (f: string) => !this.compiling.has(f) || this.gl.getProgramParameter(this.compiling.get(f)!, status);
      // a lost context never finishes: stop waiting, so the render that asked fails and the engine goes on
      while (!this.gl.isContextLost() && !todo.every(built)) await new Promise((r) => setTimeout(r, 4));
    }
    for (const f of todo) if (this.compiling.has(f)) this.program(f);
  }

  // ------------------------------------------------------------ surfaces

  private create(width: number, height: number, format: Format): Surface {
    const gl = this.gl, info = this.formats[format], tex = gl.createTexture();
    if (!tex) throw new GpuError("The GPU is out of memory.");
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texImage2D(gl.TEXTURE_2D, 0, info.internal, width, height, 0, info.format, info.type, null);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, this.filterOf(format));
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, this.filterOf(format));
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    return { tex, width, height, format, bytes: width * height * info.bytes, mipped: false, fb: null };
  }

  /** 32-bit floats are read texel by texel (bilin in glsl.ts): Safari can't filter them. */
  private filterOf(format: Format) {
    return format === "rgba32f" || format === "r32f" ? this.gl.NEAREST : this.gl.LINEAR;
  }

  private bind(s: Surface | null): number {
    const gl = this.gl;
    if (!s) {
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      return gl.FRAMEBUFFER_COMPLETE;
    }
    if (!s.fb) {
      s.fb = gl.createFramebuffer();
      gl.bindFramebuffer(gl.FRAMEBUFFER, s.fb);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, s.tex, 0);
      return gl.checkFramebufferStatus(gl.FRAMEBUFFER);
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER, s.fb);
    return gl.FRAMEBUFFER_COMPLETE;
  }

  private destroy(s: Surface) {
    if (s.fb) this.gl.deleteFramebuffer(s.fb);
    this.gl.deleteTexture(s.tex);
  }

  /** A target to draw into, from the spare ones when one fits. Give it back with release(). */
  target(width: number, height: number, format: Format = "rgba8"): Surface {
    width = Math.max(1, Math.round(width));
    height = Math.max(1, Math.round(height));
    const list = this.spare.get(`${width}x${height}:${format}`);
    if (list?.length) { // one still holding kept work (see kept) only when no other fits
      let i = list.length - 1;
      while (i > 0 && this.holds.has(list[i])) i--;
      const [s] = list.splice(i, 1);
      this.holds.delete(s);
      this.spareBytes -= s.bytes;
      s.mipped = false;
      this.lentCount++;
      return s;
    }
    if (this.gl.isContextLost()) throw new GpuError("The GPU context was lost.");
    const made = this.create(width, height, format);
    this.lentCount++;
    return made;
  }

  /** Surfaces given out (target, upload) and not given back yet: the tests check an effect leaves none behind. */
  get lent(): number {
    return this.lentCount;
  }

  /** Gives targets back for reuse; past the spare budget the oldest are freed. */
  release(...surfaces: (Surface | null | undefined)[]) {
    for (const s of surfaces) {
      if (!s) continue;
      this.lentCount--;
      const key = `${s.width}x${s.height}:${s.format}`, held = this.holds.get(s);
      if (held) held.back = ++this.givenBack;
      if (s.mipped) { // a reused target starts without levels: drop them now
        this.gl.bindTexture(this.gl.TEXTURE_2D, s.tex);
        this.gl.texParameteri(this.gl.TEXTURE_2D, this.gl.TEXTURE_MIN_FILTER, this.filterOf(s.format));
        s.mipped = false;
      }
      const list = this.spare.get(key) ?? [];
      list.push(s);
      this.spare.set(key, list);
      this.spareBytes += s.bytes;
    }
    this.trim(this.spareBudget);
  }

  /**
   * Frees spare targets and fill buffers until they fit `budget` bytes: plain targets first, the largest first, then
   * the fill buffers, the largest first, then the targets still holding kept work (see kept), the one given back
   * longest ago first. A fill buffer takes far longer to make again than a plain target (its check waits on the GPU):
   * freed first, a fill as tall as the frame was made again before every fill of a render. Kept work is often the
   * largest spare there is, and freeing it first made every render draw it again.
   */
  trim(budget: number) {
    if (this.spareBytes <= budget) return;
    const all = [...this.spare.entries()].flatMap(([key, list]) => list.map((s) => ({ key, s, bytes: s.bytes })));
    const back = (s: Surface) => this.holds.get(s)?.back ?? 0;
    all.sort((a, b) => back(a.s) - back(b.s) || b.bytes - a.bytes);
    const fills = [...this.fills].sort((a, b) => b.bytes - a.bytes);
    while (this.spareBytes > budget && (all.length || fills.length)) {
      if (fills.length && (!all.length || back(all[0].s) > 0)) {
        const fill = fills.shift()!;
        this.fills.splice(this.fills.indexOf(fill), 1);
        this.spareBytes -= fill.bytes;
        this.destroyFill(fill);
        continue;
      }
      const { key, s } = all.shift()!, list = this.spare.get(key)!;
      list.splice(list.indexOf(s), 1);
      this.spareBytes -= s.bytes;
      this.destroy(s);
    }
  }

  /** A surface from data on the CPU (rows top first). */
  upload(width: number, height: number, format: Format, data: ArrayBufferView): Surface {
    const s = this.target(width, height, format), gl = this.gl, info = this.formats[format];
    gl.bindTexture(gl.TEXTURE_2D, s.tex);
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, width, height, info.format, info.type, data);
    return s;
  }

  /**
   * A surface `make` draws from work the caller keeps and never changes (`anchor`, a kept grid or result; `tag`, all else
   * it was drawn from: sizes, settings), lent again as it is while it is still spare, without drawing it again. It goes
   * back with release() like any other; never draw into it.
   */
  kept(anchor: object, tag: string, make: () => Surface): Surface {
    const s = this.keptOn.get(anchor)?.get(tag), held = s && this.holds.get(s);
    if (s && held && held.anchor.deref() === anchor && held.tag === tag) {
      const list = this.spare.get(`${s.width}x${s.height}:${s.format}`), i = list ? list.indexOf(s) : -1;
      if (i >= 0) {
        list!.splice(i, 1);
        this.spareBytes -= s.bytes;
        this.lentCount++;
        return s;
      }
    }
    const made = make();
    this.holds.set(made, { anchor: new WeakRef(anchor), tag, back: 0 });
    let tags = this.keptOn.get(anchor);
    if (!tags) this.keptOn.set(anchor, (tags = new Map()));
    tags.delete(tag);
    tags.set(tag, made);
    if (tags.size > KEPT_TAGS) tags.delete(tags.keys().next().value!);
    return made;
  }

  /** upload() for data the caller never changes once made (a kept result, a fixed table): sent once (see kept). */
  uploadKept(width: number, height: number, format: Format, data: ArrayBufferView): Surface {
    return this.kept(data, `${width}x${height}:${format}`, () => this.upload(width, height, format, data));
  }

  /** A surface about to be drawn into: its mip levels and any kept work it held are no longer its pixels. */
  private written(s: Surface) {
    s.mipped = false;
    this.holds.delete(s);
  }

  /** A surface from a decoded picture (rows top first, alpha not premultiplied), its own size. */
  uploadImage(image: ImageBitmap): Surface {
    const s = this.target(image.width, image.height, "rgba8"), gl = this.gl;
    gl.bindTexture(gl.TEXTURE_2D, s.tex);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, gl.RGBA, gl.UNSIGNED_BYTE, image);
    return s;
  }

  /**
   * A surface from a 2D canvas, its alpha not premultiplied. Uploading the canvas itself matters: the unpack settings
   * apply to a canvas, while an ImageBitmap keeps its own, and a canvas's bitmap comes premultiplied, which made
   * anything partly see-through (soft edges, a faded block, a shadow) come out too dark.
   */
  uploadCanvas(canvas: OffscreenCanvas): Surface {
    const s = this.target(canvas.width, canvas.height, "rgba8"), gl = this.gl;
    gl.bindTexture(gl.TEXTURE_2D, s.tex);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, gl.RGBA, gl.UNSIGNED_BYTE, canvas);
    return s;
  }

  /** Builds a surface's mip levels, so a much smaller grid can be sampled from it (gpu/passes.ts sample). */
  mipmaps(s: Surface) {
    if (s.mipped) return;
    const gl = this.gl;
    gl.bindTexture(gl.TEXTURE_2D, s.tex);
    gl.generateMipmap(gl.TEXTURE_2D);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    s.mipped = true;
  }

  // ------------------------------------------------------------ passes

  /**
   * Runs a program over the whole of a target (or the canvas, with null), setting its uniforms by name; with `rows`
   * [from, to), over those rows alone, so a heavy pass can be drawn a strip at a time (see flush). A target over
   * STRIP_PIXELS is drawn so on its own, the same pixels: one draw over an export's 54 million pixels held the GPU,
   * and the page's frames with it, for 100 ms and more on a laptop's integrated GPU.
   */
  draw(program: Program | string, target: Surface | null, uniforms: Uniforms = {}, size?: { width: number; height: number }, rows?: readonly [number, number]) {
    const gl = this.gl, p = typeof program === "string" ? this.program(program) : program;
    if (this.bind(target) !== gl.FRAMEBUFFER_COMPLETE) throw new GpuError(`The GPU can't draw into a ${target?.format} target.`);
    if (target) this.written(target);
    const w = target?.width ?? size!.width, h = target?.height ?? size!.height;
    gl.viewport(0, 0, w, h);
    gl.useProgram(p.prog);
    const all: Uniforms = { u_size: [w, h], ...uniforms };
    for (const [name, value] of Object.entries(all)) {
      const u = p.uniforms.get(name);
      if (!u) continue; // optimised away, or not used by this program
      if (isSurface(value)) {
        if (value === target) throw new GpuError(`A pass reads ${name} from the target it draws into.`);
        const unit = p.units.get(name)!;
        gl.activeTexture(gl.TEXTURE0 + unit);
        gl.bindTexture(gl.TEXTURE_2D, value.tex);
        gl.uniform1i(u.loc, unit);
        continue;
      }
      this.set(u, value);
    }
    const strip = rows ? rows[1] - rows[0] : Math.max(1, Math.floor(STRIP_PIXELS / w)), from = rows?.[0] ?? 0, to = rows?.[1] ?? h;
    if (!rows && strip >= h) {
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      return;
    }
    gl.enable(gl.SCISSOR_TEST);
    for (let y = from; y < to; y += strip) {
      gl.scissor(0, y, w, Math.min(to, y + strip) - y);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      if (!rows) gl.flush();
    }
    gl.disable(gl.SCISSOR_TEST);
  }

  /** Hands the GPU what it was given so far: between strips of a heavy pass, so the page's own frames can be drawn between them. */
  flush() {
    this.gl.flush();
  }

  private set(u: { loc: WebGLUniformLocation; type: number }, value: Exclude<UniformValue, Surface>) {
    const gl = this.gl, v = typeof value === "boolean" ? (value ? 1 : 0) : value;
    switch (u.type) {
      case gl.FLOAT: return typeof v === "number" ? gl.uniform1f(u.loc, v) : gl.uniform1fv(u.loc, v as Float32List);
      case gl.FLOAT_VEC2: return gl.uniform2fv(u.loc, v as Float32List);
      case gl.FLOAT_VEC3: return gl.uniform3fv(u.loc, v as Float32List);
      case gl.FLOAT_VEC4: return gl.uniform4fv(u.loc, v as Float32List);
      case gl.INT: case gl.BOOL: return typeof v === "number" ? gl.uniform1i(u.loc, v) : gl.uniform1iv(u.loc, v as Int32List);
      case gl.INT_VEC2: return gl.uniform2iv(u.loc, v as Int32List);
      case gl.INT_VEC4: return gl.uniform4iv(u.loc, v as Int32List);
      case gl.FLOAT_MAT3: return gl.uniformMatrix3fv(u.loc, false, v as Float32List);
      default: throw new GpuError(`No setter for uniform type ${u.type}.`);
    }
  }

  /** A surface's pixels on the CPU, rows top first: bytes for byte formats, floats (four a pixel) for float ones. */
  read(s: Surface): Uint8Array | Float32Array {
    return this.readBack(s, s.width, s.height);
  }

  /** The first `width` × `height` pixels of `on`, or of the canvas when null: floats for a float format, else bytes. */
  private readBack(on: Surface | null, width: number, height: number): Uint8Array | Float32Array {
    const gl = this.gl, float = on !== null && this.formats[on.format].float;
    this.bind(on);
    const out = float ? new Float32Array(width * height * 4) : new Uint8Array(width * height * 4);
    gl.readPixels(0, 0, width, height, gl.RGBA, float ? gl.FLOAT : gl.UNSIGNED_BYTE, out);
    return out;
  }

  // ------------------------------------------------------------ polygons

  private polygons: { prog: WebGLProgram; size: WebGLUniformLocation; vao: WebGLVertexArrayObject; buffer: WebGLBuffer } | null = null;

  private polygonProgram() {
    if (this.polygons) return this.polygons;
    const gl = this.gl, prog = gl.createProgram()!;
    for (const [type, source] of [[gl.VERTEX_SHADER, POLY_VERTEX], [gl.FRAGMENT_SHADER, POLY_FRAGMENT]] as const) {
      const shader = gl.createShader(type)!;
      gl.shaderSource(shader, source);
      gl.compileShader(shader);
      gl.attachShader(prog, shader);
    }
    gl.bindAttribLocation(prog, 0, "a_pos");
    gl.linkProgram(prog);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) throw new GpuError(`The polygon program failed to build: ${gl.getProgramInfoLog(prog)}`);
    const vao = gl.createVertexArray()!, buffer = gl.createBuffer()!;
    gl.bindVertexArray(vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    gl.bindVertexArray(this.vao);
    return (this.polygons = { prog, size: gl.getUniformLocation(prog, "u_size")!, vao, buffer });
  }

  /**
   * Polygons filled with antialiasing, as a canvas fills a path: an r8 surface holding the share of each pixel they
   * cover. A polygon is a closed run of points (x, y, x, y…) in the surface's pixels, y down. Within a batch the
   * polygons fill as one path with the nonzero rule (his code fills many ribbons a path at a time); batches add up.
   * Stencil, then cover, in a multisampled buffer kept for the next call at its size. With `strips`, each polygon is a band
   * given as its two edges' points in turn (top, bottom, top, bottom…): the polygon of its top edge forward and its
   * bottom edge back, cut into the quads between, which count the same windings without a fan's sweep across a curve.
   */
  coverage(width: number, height: number, polygons: readonly ArrayLike<number>[], batch = 300, strips = false): Surface {
    const gl = this.gl, p = this.polygonProgram(), fill = this.fillFor(width, height);
    try {
      gl.bindFramebuffer(gl.FRAMEBUFFER, fill.fb);
      gl.viewport(0, 0, width, height);
      gl.clearColor(0, 0, 0, 0);
      gl.clearStencil(0);
      gl.clear(gl.COLOR_BUFFER_BIT | gl.STENCIL_BUFFER_BIT);
      gl.useProgram(p.prog);
      gl.uniform2f(p.size, width, height);
      gl.bindVertexArray(p.vao);
      gl.bindBuffer(gl.ARRAY_BUFFER, p.buffer);
      gl.enable(gl.STENCIL_TEST);
      for (let start = 0; start < polygons.length; start += batch) {
        const group = polygons.slice(start, start + batch);
        let fans = 0;
        for (const poly of group) fans += Math.max(0, poly.length / 2 - 2); // a band's quads make as many triangles as its polygon's fan
        const data = new Float32Array(fans * 6 + 12);
        let at = 0, x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity, area = 0;
        for (const poly of group) {
          for (let i = 0; i < poly.length; i += 2) {
            x0 = Math.min(x0, poly[i]); x1 = Math.max(x1, poly[i]);
            y0 = Math.min(y0, poly[i + 1]); y1 = Math.max(y1, poly[i + 1]);
          }
          if (strips)
            for (let i = 0; i + 7 < poly.length; i += 4) { // the quad top i, top i+1, bottom i+1, bottom i, as two triangles turning its way
              data[at++] = poly[i]; data[at++] = poly[i + 1];
              data[at++] = poly[i + 4]; data[at++] = poly[i + 5];
              data[at++] = poly[i + 6]; data[at++] = poly[i + 7];
              data[at++] = poly[i]; data[at++] = poly[i + 1];
              data[at++] = poly[i + 6]; data[at++] = poly[i + 7];
              data[at++] = poly[i + 2]; data[at++] = poly[i + 3];
            }
          else
            for (let i = 2; i + 3 < poly.length; i += 2) {
              data[at++] = poly[0]; data[at++] = poly[1];
              data[at++] = poly[i]; data[at++] = poly[i + 1];
              data[at++] = poly[i + 2]; data[at++] = poly[i + 3];
            }
        }
        if (!fans) continue;
        for (let t = 0; t < at; t += 6) area += Math.abs((data[t + 2] - data[t]) * (data[t + 5] - data[t + 1]) - (data[t + 4] - data[t]) * (data[t + 3] - data[t + 1])) / 2;
        // the cover runs over the triangles themselves when they take less room than the batch's box (slivers scattered
        // over the frame), else over the box (a fan sweeping across a long curve): every sample with a winding lies in both
        const box = area > (x1 - x0) * (y1 - y0);
        if (box) data.set([x0, y0, x1, y0, x0, y1, x0, y1, x1, y0, x1, y1], at);
        gl.bufferData(gl.ARRAY_BUFFER, data, gl.STREAM_DRAW);
        // stencil: every triangle of every fan counts its winding at each sample
        gl.colorMask(false, false, false, false);
        gl.stencilFunc(gl.ALWAYS, 0, 0xff);
        gl.stencilOpSeparate(gl.FRONT, gl.KEEP, gl.KEEP, gl.INCR_WRAP);
        gl.stencilOpSeparate(gl.BACK, gl.KEEP, gl.KEEP, gl.DECR_WRAP);
        gl.drawArrays(gl.TRIANGLES, 0, fans * 3);
        // cover: the samples with a winding other than zero, which are reset as they are covered
        gl.colorMask(true, true, true, true);
        gl.stencilFunc(gl.NOTEQUAL, 0, 0xff);
        gl.stencilOp(gl.ZERO, gl.ZERO, gl.ZERO);
        if (box) gl.drawArrays(gl.TRIANGLES, fans * 3, 6);
        else gl.drawArrays(gl.TRIANGLES, 0, fans * 3);
      }
      gl.disable(gl.STENCIL_TEST);
      gl.bindVertexArray(this.vao);
      const out = this.target(width, height, "r8");
      this.bind(out);
      // Cleared first: on SwiftShader (ANGLE on Vulkan) a resolve into a target taken back from the spare ones, once
      // read by a pass, came out empty or stale when another fill followed before it was used.
      gl.clear(gl.COLOR_BUFFER_BIT);
      gl.bindFramebuffer(gl.READ_FRAMEBUFFER, fill.fb);
      gl.blitFramebuffer(0, 0, width, height, 0, 0, width, height, gl.COLOR_BUFFER_BIT, gl.NEAREST);
      gl.bindFramebuffer(gl.READ_FRAMEBUFFER, null);
      out.mipped = false;
      return out;
    } finally {
      gl.disable(gl.STENCIL_TEST);
      gl.bindVertexArray(this.vao);
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      this.keepFill(fill);
    }
  }

  private painter: { prog: WebGLProgram; size: WebGLUniformLocation; top: WebGLUniformLocation; vao: WebGLVertexArrayObject; buffer: WebGLBuffer } | null = null;

  private paintProgram() {
    if (this.painter) return this.painter;
    const gl = this.gl, prog = gl.createProgram()!;
    for (const [type, source] of [[gl.VERTEX_SHADER, PAINT_VERTEX], [gl.FRAGMENT_SHADER, PAINT_FRAGMENT]] as const) {
      const shader = gl.createShader(type)!;
      gl.shaderSource(shader, source);
      gl.compileShader(shader);
      gl.attachShader(prog, shader);
    }
    gl.bindAttribLocation(prog, 0, "a_pos");
    gl.bindAttribLocation(prog, 1, "a_rgb");
    gl.linkProgram(prog);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) throw new GpuError(`The paint program failed to build: ${gl.getProgramInfoLog(prog)}`);
    const vao = gl.createVertexArray()!, buffer = gl.createBuffer()!;
    gl.bindVertexArray(vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 20, 0);
    gl.enableVertexAttribArray(1);
    gl.vertexAttribPointer(1, 3, gl.FLOAT, false, 20, 8);
    gl.bindVertexArray(this.vao);
    return (this.painter = { prog, size: gl.getUniformLocation(prog, "u_size")!, top: gl.getUniformLocation(prog, "u_top")!, vao, buffer });
  }

  /**
   * Convex polygons each filled in its own colour with antialiasing, as tiles laid side by side: an rgba8 surface,
   * premultiplied, its alpha the share of each pixel they cover. A polygon is a run of points (x, y, x, y…) in the
   * surface's pixels, y down, its colour three floats 0..1 in `rgb`, one set a polygon. Polygons should not overlap:
   * where they do, the later one wins at each sample. Two sharing an edge leave no seam between them, as each sample
   * falls in one of them; a canvas leaves a hairline there. More than `most` pixels are filled in bands of rows.
   */
  paint(width: number, height: number, polygons: readonly (ArrayLike<number> | null)[], rgb: ArrayLike<number>, most = PAINT_BAND): Surface {
    const gl = this.gl, p = this.paintProgram(), band = Math.max(1, Math.min(height, Math.floor(most / width)));
    // the triangles, a batch at a time, each vertex with its polygon's colour: made once, drawn into every band
    const batches: Float32Array[] = [], batch = 4000;
    for (let start = 0; start < polygons.length; start += batch) {
      const end = Math.min(polygons.length, start + batch);
      let fans = 0;
      for (let q = start; q < end; q++) fans += Math.max(0, (polygons[q]?.length ?? 0) / 2 - 2);
      if (!fans) continue;
      const data = new Float32Array(fans * 15);
      let at = 0;
      for (let q = start; q < end; q++) {
        const poly = polygons[q];
        if (!poly) continue;
        const r = rgb[q * 3], g = rgb[q * 3 + 1], b = rgb[q * 3 + 2];
        for (let i = 2; i + 3 < poly.length; i += 2)
          for (const v of [0, i, i + 2]) {
            data[at++] = poly[v]; data[at++] = poly[v + 1];
            data[at++] = r; data[at++] = g; data[at++] = b;
          }
      }
      batches.push(data);
    }
    const out = this.target(width, height, "rgba8");
    let fill: Fill | null = null, strip: Surface | null = null;
    try {
      // a large picture is filled in bands, so the multisampled buffer stays within what a GPU will give
      for (let top = 0; top < height; top += band) {
        const rows = Math.min(band, height - top);
        if (!fill || fill.height !== rows) {
          if (fill) {
            this.keepFill(fill);
            fill = null; // kept now: if fillFor throws, finally must not keep it again
          }
          fill = this.fillFor(width, rows, true);
        }
        gl.bindFramebuffer(gl.FRAMEBUFFER, fill.fb);
        gl.viewport(0, 0, width, rows);
        gl.clearColor(0, 0, 0, 0);
        gl.clear(gl.COLOR_BUFFER_BIT);
        gl.useProgram(p.prog);
        gl.uniform2f(p.size, width, rows);
        gl.uniform1f(p.top, top);
        gl.bindVertexArray(p.vao);
        gl.bindBuffer(gl.ARRAY_BUFFER, p.buffer);
        for (const data of batches) {
          gl.bufferData(gl.ARRAY_BUFFER, data, gl.STREAM_DRAW);
          gl.drawArrays(gl.TRIANGLES, 0, data.length / 5);
        }
        gl.bindVertexArray(this.vao);
        // a multisampled buffer resolves only into the same rectangle: a band goes through a surface of its own size
        const whole = rows === height;
        if (!whole && strip?.height !== rows) strip = this.swapStrip(strip, width, rows);
        const to: Surface = whole ? out : strip!;
        this.bind(to);
        gl.bindFramebuffer(gl.READ_FRAMEBUFFER, fill.fb);
        gl.blitFramebuffer(0, 0, width, rows, 0, 0, width, rows, gl.COLOR_BUFFER_BIT, gl.NEAREST);
        if (!whole) {
          this.bind(out);
          gl.bindFramebuffer(gl.READ_FRAMEBUFFER, to.fb);
          gl.blitFramebuffer(0, 0, width, rows, 0, top, width, top + rows, gl.COLOR_BUFFER_BIT, gl.NEAREST);
        }
        gl.bindFramebuffer(gl.READ_FRAMEBUFFER, null);
      }
      out.mipped = false;
      return out;
    } catch (e) {
      this.release(out);
      throw e;
    } finally {
      gl.bindVertexArray(this.vao);
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      if (fill) this.keepFill(fill);
      this.release(strip);
    }
  }

  /** A band's surface for paint(), width × rows, in place of the last one. */
  private swapStrip(last: Surface | null, width: number, rows: number): Surface {
    this.release(last);
    const strip = this.target(width, rows, "rgba8");
    if (this.bind(strip) !== this.gl.FRAMEBUFFER_COMPLETE) throw new GpuError("The GPU can't draw into an rgba8 target.");
    return strip;
  }


  /** A fill kept for the next call at its size and kind: the last two, in the spare budget. */
  private keepFill(fill: Fill) {
    this.fills.push(fill);
    this.spareBytes += fill.bytes;
    if (this.fills.length > KEPT_FILLS) {
      const oldest = this.fills.shift()!;
      this.spareBytes -= oldest.bytes;
      this.destroyFill(oldest);
    }
    this.trim(this.spareBudget);
  }

  // ------------------------------------------------------------ marks

  private markParts: { prog: WebGLProgram; size: WebGLUniformLocation; atlas: WebGLUniformLocation | null; cell: WebGLUniformLocation | null; per: WebGLUniformLocation | null; vao: WebGLVertexArrayObject; buffer: WebGLBuffer; kinds: WebGLBuffer; corners: WebGLBuffer } | null = null;

  private markProgram() {
    if (this.markParts) return this.markParts;
    const gl = this.gl, prog = gl.createProgram()!;
    for (const [type, source] of [[gl.VERTEX_SHADER, MARK_VERTEX], [gl.FRAGMENT_SHADER, MARK_FRAGMENT]] as const) {
      const shader = gl.createShader(type)!;
      gl.shaderSource(shader, source);
      gl.compileShader(shader);
      gl.attachShader(prog, shader);
    }
    ["a_corner", "a_shape", "a_line", "a_rgb", "a_kind"].forEach((name, at) => gl.bindAttribLocation(prog, at, name));
    gl.linkProgram(prog);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) throw new GpuError(`The mark program failed to build: ${gl.getProgramInfoLog(prog)}`);
    const vao = gl.createVertexArray()!, corners = gl.createBuffer()!, buffer = gl.createBuffer()!, kinds = gl.createBuffer()!;
    gl.bindVertexArray(vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, corners);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([0, 0, 1, 0, 0, 1, 0, 1, 1, 0, 1, 1]), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    for (const [at, size, offset] of [[1, 4, 0], [2, 2, 16], [3, 3, 24]]) {
      gl.enableVertexAttribArray(at);
      gl.vertexAttribPointer(at, size, gl.FLOAT, false, 36, offset);
      gl.vertexAttribDivisor(at, 1);
    }
    gl.bindBuffer(gl.ARRAY_BUFFER, kinds); // a kind a mark, when a draw mixes them: switched on only then
    gl.vertexAttribPointer(4, 1, gl.UNSIGNED_BYTE, false, 1, 0);
    gl.vertexAttribDivisor(4, 1);
    gl.bindVertexArray(this.vao);
    const at = (name: string) => gl.getUniformLocation(prog, name);
    return (this.markParts = { prog, size: at("u_size")!, atlas: at("u_atlas"), cell: at("u_cell"), per: at("u_per"), vao, buffer, kinds, corners });
  }

  /**
   * Marks laid over `target` one after another, as a canvas putting them down in turn would: each in its colour at
   * its opacity, a pixel taking the share of it the mark covers, laid over (`over`) or added (`add`, a canvas's
   * "lighter"). 9 floats a mark, in the target's pixels, y down: its shape (4), a stroke's width, its opacity, and its
   * colour as r, g, b bytes. The shape of a speck or a rectangle is its centre x, y, its width and height; a speck
   * under a pixel puts a faint pixel down, its opacity times its area (his Dust). A stroke's is its two ends, and its
   * caps are round. A sprite's is the rectangle it is drawn into; its stroke width is the number of its cell in
   * `atlas` (cells `cell` texels in size, `per` to a row), and its colour multiplies the cell's. `kind` may instead
   * give each mark its own, a MARK_KINDS number a mark, so a sprite and the strokes laid on it go down before the next
   * sprite. The target's alpha channel is left as it was.
   */
  marks(target: Surface, kind: MarkKind | Uint8Array, marks: Float32Array, blend: "over" | "add" = "over", atlas?: { surface: Surface; cell: readonly [number, number]; per: number }) {
    const gl = this.gl, p = this.markProgram(), count = Math.floor(marks.length / 9), mixed = typeof kind !== "string";
    if (!count) return;
    if (mixed && kind.length < count) throw new GpuError("Mixed marks need a kind for every mark.");
    if (this.bind(target) !== gl.FRAMEBUFFER_COMPLETE) throw new GpuError(`The GPU can't draw into a ${target.format} target.`);
    this.written(target);
    try {
      gl.viewport(0, 0, target.width, target.height);
      gl.useProgram(p.prog);
      gl.uniform2f(p.size, target.width, target.height);
      const sprites = mixed ? kind.subarray(0, count).includes(MARK_KINDS.sprites) : kind === "sprites";
      if (sprites && !atlas) throw new GpuError("Sprites need an atlas.");
      if (sprites && atlas) {
        if (atlas.surface === target) throw new GpuError("Sprites read their atlas from the target they draw into.");
        gl.activeTexture(gl.TEXTURE0);
        gl.bindTexture(gl.TEXTURE_2D, atlas.surface.tex);
        gl.uniform1i(p.atlas, 0);
        gl.uniform2f(p.cell, atlas.cell[0], atlas.cell[1]);
        gl.uniform1i(p.per, atlas.per);
      } else {
        // no atlas: unit 0 holds nothing, so it can never be the target (a feedback loop stops the draw)
        gl.activeTexture(gl.TEXTURE0);
        gl.bindTexture(gl.TEXTURE_2D, null);
      }
      gl.bindVertexArray(p.vao);
      if (mixed) {
        gl.bindBuffer(gl.ARRAY_BUFFER, p.kinds);
        gl.bufferData(gl.ARRAY_BUFFER, kind.subarray(0, count), gl.STREAM_DRAW);
        gl.enableVertexAttribArray(4);
      } else {
        gl.disableVertexAttribArray(4);
        gl.vertexAttrib1f(4, MARK_KINDS[kind]);
      }
      gl.bindBuffer(gl.ARRAY_BUFFER, p.buffer);
      gl.bufferData(gl.ARRAY_BUFFER, marks.subarray(0, count * 9), gl.STREAM_DRAW);
      gl.enable(gl.BLEND);
      gl.blendFuncSeparate(gl.SRC_ALPHA, blend === "add" ? gl.ONE : gl.ONE_MINUS_SRC_ALPHA, gl.ZERO, gl.ONE);
      gl.drawArraysInstanced(gl.TRIANGLES, 0, 6, count);
    } finally {
      gl.disable(gl.BLEND);
      gl.bindVertexArray(this.vao);
    }
  }

  /** A multisampled buffer to fill `width` × `height` in: a kept one of that size, or a new one. */
  private fillFor(width: number, height: number, rgba = false): Fill {
    const at = this.fills.findIndex((f) => f.width === width && f.height === height && f.rgba === rgba);
    if (at >= 0) {
      const [kept] = this.fills.splice(at, 1);
      this.spareBytes -= kept.bytes;
      return kept;
    }
    if (this.gl.isContextLost()) throw new GpuError("The GPU context was lost.");
    // 8 samples, fewer past FILL_BUDGET (its colour and a stencil byte a sample): coverage() at 8192 × 4584 would take
    // 600 MB with eight, more than many devices give, while pixels that small hide the coarser edge
    const gl = this.gl, perSample = (rgba ? 4 : 1) + 1;
    let samples = Math.min(8, gl.getParameter(gl.MAX_SAMPLES) as number);
    while (samples > 2 && width * height * samples * perSample > FILL_BUDGET) samples >>= 1;
    const fill: Fill = { width, height, rgba, colour: gl.createRenderbuffer(), stencil: gl.createRenderbuffer(), fb: gl.createFramebuffer(), bytes: 0 };
    gl.bindRenderbuffer(gl.RENDERBUFFER, fill.colour);
    gl.renderbufferStorageMultisample(gl.RENDERBUFFER, samples, rgba ? gl.RGBA8 : gl.R8, width, height);
    gl.bindFramebuffer(gl.FRAMEBUFFER, fill.fb);
    gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.RENDERBUFFER, fill.colour);
    const attach = (format: number) => {
      gl.bindRenderbuffer(gl.RENDERBUFFER, fill.stencil);
      gl.renderbufferStorageMultisample(gl.RENDERBUFFER, samples, format, width, height);
      gl.framebufferRenderbuffer(gl.FRAMEBUFFER, format === gl.STENCIL_INDEX8 ? gl.STENCIL_ATTACHMENT : gl.DEPTH_STENCIL_ATTACHMENT, gl.RENDERBUFFER, fill.stencil);
    };
    attach(this.stencilFormat ?? gl.STENCIL_INDEX8);
    if (this.stencilFormat === null) {
      if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE) this.stencilFormat = gl.STENCIL_INDEX8;
      else { // some drivers want depth with their stencil
        gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.STENCIL_ATTACHMENT, gl.RENDERBUFFER, null);
        attach((this.stencilFormat = gl.DEPTH24_STENCIL8));
      }
    }
    fill.bytes = width * height * samples * ((rgba ? 4 : 1) + (this.stencilFormat === gl.STENCIL_INDEX8 ? 1 : 4));
    if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) {
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      this.destroyFill(fill);
      throw new GpuError("The GPU can't fill shapes here.");
    }
    return fill;
  }

  private destroyFill(fill: Fill) {
    this.gl.deleteFramebuffer(fill.fb);
    this.gl.deleteRenderbuffer(fill.colour);
    this.gl.deleteRenderbuffer(fill.stencil);
  }

  /**
   * Waits for the GPU to finish what it was given, reading a pixel (gl.finish can return early) of `on`, the surface
   * just drawn, or else of the canvas. For timings. Not the canvas before a frame has sized it: a read there would
   * have the browser give it a buffer of the last frame's size, to be thrown away.
   */
  sync(on: Surface | null = null) {
    this.readBack(on, 1, 1);
  }

  /** Frees everything: the context is being given up or was lost. */
  dispose() {
    if (!this.gl.isContextLost()) {
      for (const list of this.spare.values()) for (const s of list) this.destroy(s);
      for (const fill of this.fills) this.destroyFill(fill);
      for (const p of this.programs.values()) this.gl.deleteProgram(p.prog);
      for (const p of [this.polygons, this.painter, this.markParts]) {
        if (!p) continue;
        this.gl.deleteProgram(p.prog);
        this.gl.deleteBuffer(p.buffer);
        this.gl.deleteVertexArray(p.vao);
      }
      if (this.markParts) for (const b of [this.markParts.kinds, this.markParts.corners]) this.gl.deleteBuffer(b);
      this.destroy(this.noise);
    }
    this.spare.clear();
    this.fills = [];
    this.programs.clear();
    this.compiling.clear();
    this.polygons = null;
    this.painter = null;
    this.markParts = null;
    this.spareBytes = 0;
  }
}
