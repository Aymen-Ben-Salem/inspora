import { hexToOklab } from "../../color/oklab";
import type { EffectSetting } from "../effects/types";
import { type Catalog, type EffectProgram, type LookProgram, changesEveryFrameIn, lookIn } from "./catalog";
import type { BackgroundDesign, DrawResult, FrameRequest } from "./design";
import { VERTEX } from "./glsl";
import { GLYPH_FONT_URL, asciiCell, drawGlyphAtlas, glyphFontFamily } from "./glyphs";
import { effectKey, effectSource, lookKey, lookSource, passKey, passSource, type LookVariant, type PassName } from "./programs";

// The WebGL2 renderer: framework-free, so the Code export carries it as it is (ticket 08). It draws the looks and
// effects of the catalog it is given and imports no others: the editor gives it all of them, exported code only
// its design's own.
//
// A frame, in passes:
//   1. a look with a pre-pass draws its slow field into a texture (Contours' terrain);
//   2. the look draws linear light into a half-float target (light may go above 1);
//   3. linear effects, in the effects list's order, each from one target into the other;
//   4. when supersampling, each 2x2 block is averaged down to the frame;
//   5. the tone pass maps light to sRGB, burning anything over 1 towards white;
//   6. display effects, in order, on the sRGB picture at its final size;
//   7. Mirror turns the finished picture over.
// The last pass draws to the canvas with a 1-step dither so gradients don't band; with Mirror on, it draws the
// finished, dithered picture into an 8-bit target that the flip copies as it is. Every program is small and
// links in the background (KHR_parallel_shader_compile): a frame whose programs are still linking returns
// "waiting" and the canvas keeps what it showed.
//
// One renderer per canvas, for as long as the canvas lives: a canvas never gets a second context, and React can
// stop and restart a canvas's effects without removing it (a page kept hidden for Back, Strict Mode). A context
// the GPU drops is asked back, and everything is made again when it returns.

type Program = {
  program: WebGLProgram;
  fragment: WebGLShader | null;
  state: "linking" | "ready" | "failed";
  /** Asked for during this draw: its status is read on a later frame, so a fresh link never blocks this one. */
  fresh: boolean;
  uniforms: Map<string, WebGLUniformLocation | null>;
};

type Target = { texture: WebGLTexture; framebuffer: WebGLFramebuffer; width: number; height: number };

/**
 * Two targets of one size to draw back and forth, the blur pyramid's levels once an effect asks for it, and the
 * finished picture in 8 bits once Mirror asks for it.
 */
type TargetSet = { width: number; height: number; a: Target; b: Target; down: Target[] | null; up: Target[] | null; finished: Target | null; used: number };

/** The ASCII glyph atlas for one set, cell size and font, as a texture. */
type Atlas = { texture: WebGLTexture; count: number; cell: { width: number; height: number } };
/** How many glyph atlases a renderer keeps (a Size slider drawn through makes one per cell size). */
const KEPT_ATLASES = 8;

type Frame = {
  phase: number;
  frame: number;
  dither: number;
  colours: Float32Array;
  count: number;
  focus: [number, number];
};

type Samplers = { uSource?: WebGLTexture; uBlur?: WebGLTexture; uLevel?: WebGLTexture; uPrePass?: WebGLTexture; uGlyphs?: WebGLTexture };
const UNITS: Record<keyof Samplers, number> = { uSource: 0, uBlur: 1, uLevel: 1, uPrePass: 2, uGlyphs: 2 };

type ActiveEffect = { effect: EffectProgram; setting: EffectSetting };

/** Whether this effect, set this way, reads the blur: some read it in one mode's option only (Torch's Frost). */
function wantsBlur({ effect, setting }: ActiveEffect): boolean {
  if (!effect.blur) return false;
  const only = effect.blur.onlyWith;
  return !only || (setting.modes[only.mode] ?? 0) === only.option;
}

export type RendererOptions = {
  /** The looks and effects it can draw: the site's catalog in the editor, a design's own in exported code. */
  catalog: Catalog;
  /** Keep the picture readable after the frame is shown (an image export reading it back later). */
  preserveDrawingBuffer?: boolean;
  /** Draw as a device without float render targets does (8-bit pictures between passes): for tests. */
  forceTargets8bit?: boolean;
  /** Where the ASCII effect's font is: the site's own copy of Inter unless the page says otherwise. */
  glyphFontUrl?: string;
};

/** Above this many pixels a target set (an export's) is freed as soon as another size is drawn. */
const LARGE_SET = 4_000_000;
/** How many other target sizes a renderer keeps ready (stills come in a few sizes). */
const KEPT_SETS = 4;

const renderers = new WeakMap<HTMLCanvasElement | OffscreenCanvas, BackgroundRenderer>();

let webgl2: boolean | undefined;

/**
 * Whether this browser can draw the backgrounds, asked once per page. A context handed out already lost (no GPU)
 * counts as none. The test context is given back at once, so it doesn't count against the browser's limit.
 */
export function supportsWebGL2(): boolean {
  if (webgl2 === undefined) {
    try {
      const gl = document.createElement("canvas").getContext("webgl2");
      webgl2 = Boolean(gl && !gl.isContextLost());
      gl?.getExtension("WEBGL_lose_context")?.loseContext();
    } catch {
      webgl2 = false;
    }
  }
  return webgl2;
}

export class BackgroundRenderer {
  readonly canvas: HTMLCanvasElement | OffscreenCanvas;
  private readonly gl: WebGL2RenderingContext;
  /** What it can draw. */
  readonly catalog: Catalog;
  private readonly force8bit: boolean;
  private readonly glyphFontUrl: string;
  private parallel: KHR_parallel_shader_compile | null = null;
  private vertex: WebGLShader | null = null;
  private triangle: WebGLBuffer | null = null;
  private vao: WebGLVertexArrayObject | null = null;
  private blank: WebGLTexture | null = null;
  private programs = new Map<string, Program>();
  private sets: TargetSet[] = [];
  private preTarget: Target | null = null;
  private atlases = new Map<string, Atlas>();
  private floatTargets = false;
  private clock = 0;
  private reported = new Set<string>();
  private warmQueue: { key: string; source: () => string }[] = [];
  private warmTimer: { idle: number } | { timeout: ReturnType<typeof setTimeout> } | null = null;
  private warmLast: { key: string; entry: Program } | null = null;
  private restoredListeners = new Set<() => void>();
  private lostListeners = new Set<() => void>();

  private readonly onLost = (event: Event) => {
    event.preventDefault(); // asks the browser to give the context back
    for (const listener of this.lostListeners) listener();
  };
  private readonly onRestored = () => {
    this.setUp();
    this.pumpWarm();
    for (const listener of this.restoredListeners) listener();
  };

  private constructor(canvas: HTMLCanvasElement | OffscreenCanvas, gl: WebGL2RenderingContext, options: RendererOptions) {
    this.canvas = canvas;
    this.gl = gl;
    this.catalog = options.catalog;
    this.force8bit = options.forceTargets8bit ?? false;
    this.glyphFontUrl = options.glyphFontUrl ?? GLYPH_FONT_URL;
    this.setUp();
    canvas.addEventListener("webglcontextlost", this.onLost as EventListener);
    canvas.addEventListener("webglcontextrestored", this.onRestored as EventListener);
  }

  /** The canvas's renderer, made the first time it's asked for. Null when the browser can't draw WebGL2. */
  static create(canvas: HTMLCanvasElement | OffscreenCanvas, options: RendererOptions): BackgroundRenderer | null {
    const kept = renderers.get(canvas);
    if (kept) return kept;
    let gl: WebGL2RenderingContext | null = null;
    try {
      gl = canvas.getContext("webgl2", {
        alpha: true, // transparent until the first frame, so whatever is behind the canvas shows while programs link
        antialias: false,
        depth: false,
        stencil: false,
        preserveDrawingBuffer: options.preserveDrawingBuffer ?? false,
        powerPreference: "high-performance",
      }) as WebGL2RenderingContext | null;
    } catch {
      gl = null;
    }
    if (!gl || gl.isContextLost()) return null;
    const renderer = new BackgroundRenderer(canvas, gl, options);
    renderers.set(canvas, renderer);
    return renderer;
  }

  /** Whether this design changes on every frame even when its loop stands still (grain is on). */
  changesEveryFrame(effects: readonly EffectSetting[] | undefined): boolean {
    return changesEveryFrameIn(this.catalog, effects);
  }

  /** True while the GPU has dropped the context; nothing draws until the browser gives it back. */
  get lost(): boolean {
    return this.gl.isContextLost();
  }

  /** False when the context can't draw to float textures: pictures between passes are 8-bit then. */
  get hasFloatTargets(): boolean {
    return this.floatTargets;
  }

  /** The longest side this GPU can draw a picture at: the least of its texture, renderbuffer and viewport limits. */
  get maxSide(): number {
    const { gl } = this;
    if (gl.isContextLost()) return 4096;
    const viewport = gl.getParameter(gl.MAX_VIEWPORT_DIMS) as Int32Array | null;
    return Math.min(gl.getParameter(gl.MAX_TEXTURE_SIZE) as number, gl.getParameter(gl.MAX_RENDERBUFFER_SIZE) as number, viewport?.[0] ?? 4096, viewport?.[1] ?? 4096);
  }

  /** The size the browser gave the canvas's picture: smaller than the canvas when it couldn't hold that much. */
  get drawingSize(): [width: number, height: number] {
    return [this.gl.drawingBufferWidth, this.gl.drawingBufferHeight];
  }

  /**
   * Frees the pictures kept between frames (the targets of every size and the pre-pass), keeping the programs: an
   * export's are large, and the next draw makes what it needs again.
   */
  trim() {
    if (!this.gl.isContextLost()) {
      this.sets.forEach((set) => this.freeSet(set));
      this.free(this.preTarget);
    }
    this.sets = [];
    this.preTarget = null;
  }

  /** Calls `listener` whenever the GPU drops the context; returns the way to stop. */
  onContextLost(listener: () => void): () => void {
    this.lostListeners.add(listener);
    return () => this.lostListeners.delete(listener);
  }

  /** Calls `listener` whenever a dropped context comes back; returns the way to stop. */
  onContextRestored(listener: () => void): () => void {
    this.restoredListeners.add(listener);
    return () => this.restoredListeners.delete(listener);
  }

  /** Everything the context owns. Made again after a lost context returns: the old objects are gone with it. */
  private setUp() {
    const { gl } = this;
    this.programs.clear();
    this.sets = [];
    this.preTarget = null;
    this.atlases.clear();
    this.warmLast = null;
    this.parallel = gl.getExtension("KHR_parallel_shader_compile");
    this.floatTargets = this.checkFloatTargets();
    this.vertex = gl.createShader(gl.VERTEX_SHADER);
    if (this.vertex) {
      gl.shaderSource(this.vertex, VERTEX);
      gl.compileShader(this.vertex);
    }
    this.vao = gl.createVertexArray();
    gl.bindVertexArray(this.vao);
    this.triangle = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, this.triangle);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW); // one triangle covers the frame
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    this.blank = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, this.blank);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(4));
  }

  /** Half-float targets where the GPU can draw to them; checked once per context (it is a round trip). */
  private checkFloatTargets(): boolean {
    const { gl } = this;
    if (this.force8bit) return false;
    if (!gl.getExtension("EXT_color_buffer_float") && !gl.getExtension("EXT_color_buffer_half_float")) return false;
    const texture = gl.createTexture();
    const framebuffer = gl.createFramebuffer();
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA16F, 1, 1, 0, gl.RGBA, gl.HALF_FLOAT, null);
    gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texture, 0);
    const complete = gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE;
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.deleteFramebuffer(framebuffer);
    gl.deleteTexture(texture);
    return complete;
  }

  // ---- programs -------------------------------------------------------------------------------------------

  /** The program for this key; the first ask starts compiling and linking it and never waits for that. */
  private request(key: string, source: () => string): Program {
    const existing = this.programs.get(key);
    if (existing) return existing;
    const { gl } = this;
    const fragment = gl.createShader(gl.FRAGMENT_SHADER)!;
    gl.shaderSource(fragment, source());
    gl.compileShader(fragment);
    const program = gl.createProgram()!;
    if (this.vertex) gl.attachShader(program, this.vertex);
    gl.attachShader(program, fragment);
    gl.bindAttribLocation(program, 0, "aPos");
    gl.linkProgram(program);
    const entry: Program = { program, fragment, state: "linking", fresh: true, uniforms: new Map() };
    this.programs.set(key, entry);
    return entry;
  }

  /** Reads a linking program's outcome once the driver is done; asking before then would block the page. */
  private settle(key: string, entry: Program) {
    const { gl } = this;
    if (entry.state !== "linking" || gl.isContextLost()) return;
    if (this.parallel && !gl.getProgramParameter(entry.program, this.parallel.COMPLETION_STATUS_KHR)) return;
    entry.state = gl.getProgramParameter(entry.program, gl.LINK_STATUS) ? "ready" : "failed";
    if (entry.state === "failed" && !this.reported.has(key)) {
      this.reported.add(key);
      const log = (entry.fragment && gl.getShaderInfoLog(entry.fragment)) || gl.getProgramInfoLog(entry.program);
      console.error(`Background shader "${key}" didn't link.`, log ?? "");
    }
    if (entry.fragment) {
      gl.deleteShader(entry.fragment); // the linked program keeps its code
      entry.fragment = null;
    }
  }

  private lookProgram(look: LookProgram, variant: LookVariant) {
    return this.request(lookKey(look, variant), () => lookSource(look, variant, !this.floatTargets));
  }

  private passProgram(pass: PassName) {
    return this.request(passKey(pass), () => passSource(pass, !this.floatTargets));
  }

  private effectProgram(effect: EffectProgram) {
    return this.request(effectKey(effect), () => effectSource(effect, !this.floatTargets));
  }

  /** The look programs a design needs: with float targets, a look with a pre-pass runs as two programs. */
  private lookVariants(look: LookProgram): LookVariant[] {
    return look.prePass && this.floatTargets ? ["with-pre-pass", "pre-pass"] : ["single"];
  }

  /**
   * Starts linking the programs these looks need, one at a time in idle moments, so picking one later draws at
   * once. The tone pass comes first: every frame needs it.
   */
  warm(looks: readonly LookProgram[]) {
    const queue = [{ key: passKey("tone"), source: () => passSource("tone", !this.floatTargets) }];
    for (const look of looks) {
      for (const variant of this.lookVariants(look)) {
        queue.push({ key: lookKey(look, variant), source: () => lookSource(look, variant, !this.floatTargets) });
      }
    }
    const queued = new Set(this.warmQueue.map((job) => job.key));
    this.warmQueue.push(...queue.filter((job) => !queued.has(job.key) && !this.programs.has(job.key)));
    this.pumpWarm();
  }

  private pumpWarm() {
    if (this.warmTimer || !this.warmQueue.length) return;
    const step = () => {
      this.warmTimer = null;
      if (this.gl.isContextLost()) return; // carries on when it comes back
      // One link at a time: compiling many at once can hold up the GPU process the stage draws through.
      if (this.warmLast && this.parallel) {
        this.settle(this.warmLast.key, this.warmLast.entry);
        if (this.warmLast.entry.state === "linking") return this.scheduleWarm(step);
      }
      const job = this.warmQueue.shift();
      if (!job) return;
      if (this.programs.has(job.key)) this.warmLast = null;
      else {
        const entry = this.request(job.key, job.source);
        entry.fresh = false; // idle time has passed before anything reads it
        this.warmLast = { key: job.key, entry };
      }
      this.scheduleWarm(step);
    };
    this.scheduleWarm(step);
  }

  private scheduleWarm(step: () => void) {
    // Safari has no requestIdleCallback; a short timeout stands in.
    this.warmTimer = typeof requestIdleCallback === "function" ? { idle: requestIdleCallback(step, { timeout: 500 }) } : { timeout: setTimeout(step, 50) };
  }

  /** Whether every program this design needs has linked (a draw now wouldn't wait). */
  isReady(design: BackgroundDesign, supersample: 1 | 2 = 1): boolean {
    return this.programsFor(design, supersample).every(({ key, entry }) => {
      entry.fresh = false;
      this.settle(key, entry);
      return entry.state === "ready";
    });
  }

  /**
   * The blur passes for an effect. In 8 bits a display effect's blur keeps sRGB as it is, and an effect that reads
   * only the blur's light gets the light alone, in 16 bits (in 8 its slopes and contours turn to noise or steps).
   */
  private blurPasses(effect: EffectProgram): [PassName, PassName] {
    if (this.floatTargets) return ["blur-down", "blur-up"];
    const display = effect.stage === "display";
    if (effect.blur?.light) return display ? ["blur-down-light-display", "blur-up-light-display"] : ["blur-down-light", "blur-up-light"];
    return display ? ["blur-down-display", "blur-up-display"] : ["blur-down", "blur-up"];
  }

  /** Every program a frame of this design needs, asked for together so they link side by side. */
  private programsFor(design: BackgroundDesign, supersample: 1 | 2) {
    const look = lookIn(this.catalog, design.look);
    const keys: { key: string; entry: Program }[] = [];
    const add = (key: string, entry: Program) => {
      if (!keys.some((known) => known.key === key)) keys.push({ key, entry });
    };
    for (const variant of this.lookVariants(look)) add(lookKey(look, variant), this.lookProgram(look, variant));
    add(passKey("tone"), this.passProgram("tone"));
    if (supersample > 1) add(passKey("resolve"), this.passProgram("resolve"));
    const effects = this.activeEffects(design.effects);
    for (const active of effects) {
      if (wantsBlur(active)) for (const pass of this.blurPasses(active.effect)) add(passKey(pass), this.passProgram(pass));
    }
    for (const { effect } of effects) add(effectKey(effect), this.effectProgram(effect));
    if (design.mirror?.[0] || design.mirror?.[1]) add(passKey("flip"), this.passProgram("flip"));
    return keys;
  }

  /** The design's effects that exist, in the catalog's order (the order they stack in). */
  private activeEffects(settings: readonly EffectSetting[] | undefined): ActiveEffect[] {
    if (!settings?.length) return [];
    const on = new Map(settings.map((setting) => [setting.id, setting]));
    return this.catalog.effects.flatMap((effect) => {
      const setting = on.get(effect.id);
      return setting ? [{ effect, setting }] : [];
    });
  }

  // ---- targets --------------------------------------------------------------------------------------------

  /** A target to draw into: half-float where the context can, else 8-bit; `eightBit` asks for 8-bit anyway. */
  private target(width: number, height: number, eightBit = false): Target {
    const { gl } = this;
    const texture = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D, texture);
    if (this.floatTargets && !eightBit) gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA16F, width, height, 0, gl.RGBA, gl.HALF_FLOAT, null);
    else gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, width, height, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    const framebuffer = gl.createFramebuffer()!;
    gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texture, 0);
    return { texture, framebuffer, width, height };
  }

  private free(target: Target | null) {
    if (!target) return;
    this.gl.deleteTexture(target.texture);
    this.gl.deleteFramebuffer(target.framebuffer);
  }

  private freeSet(set: TargetSet) {
    [set.a, set.b, ...(set.down ?? []), ...(set.up ?? []), set.finished].forEach((target) => this.free(target));
  }

  /**
   * The target set for this size. The sizes drawn lately stay (the stage, a few still sizes); a large set (an
   * export's) goes as soon as another size is drawn, and `keep` is never freed by this call.
   */
  private targetSet(width: number, height: number, keep?: TargetSet): TargetSet {
    let set = this.sets.find((candidate) => candidate.width === width && candidate.height === height);
    if (!set) {
      set = { width, height, a: this.target(width, height), b: this.target(width, height), down: null, up: null, finished: null, used: 0 };
      this.sets.push(set);
    }
    set.used = ++this.clock;
    const current = set;
    const others = this.sets.filter((candidate) => candidate !== current && candidate !== keep).sort((x, y) => y.used - x.used);
    const kept = new Set<TargetSet>([current, ...(keep ? [keep] : [])]);
    for (const candidate of others) {
      if (candidate.width * candidate.height > LARGE_SET || kept.size >= KEPT_SETS + 2) this.freeSet(candidate);
      else kept.add(candidate);
    }
    this.sets = this.sets.filter((candidate) => kept.has(candidate));
    return set;
  }

  private prePassTarget(width: number, height: number) {
    if (this.preTarget && (this.preTarget.width !== width || this.preTarget.height !== height)) {
      this.free(this.preTarget);
      this.preTarget = null;
    }
    return (this.preTarget ??= this.target(width, height));
  }

  // ---- drawing --------------------------------------------------------------------------------------------

  private uniform(entry: Program, name: string) {
    let location = entry.uniforms.get(name);
    if (location === undefined) {
      location = this.gl.getUniformLocation(entry.program, name);
      entry.uniforms.set(name, location);
    }
    return location;
  }

  /**
   * One pass: `entry` draws into `to` (the canvas when null) at that size. `finished`: this pass draws the
   * finished picture (dithered as the screen shows it), on the canvas or in the target Mirror turns over.
   */
  private run(entry: Program, to: Target | null, width: number, height: number, frame: Frame, samplers: Samplers, set?: (entry: Program) => void, finished = to === null) {
    const { gl } = this;
    gl.bindFramebuffer(gl.FRAMEBUFFER, to ? to.framebuffer : null);
    gl.viewport(0, 0, width, height);
    gl.useProgram(entry.program);
    gl.uniform2f(this.uniform(entry, "uRes"), width, height);
    gl.uniform1f(this.uniform(entry, "uPhase"), frame.phase);
    gl.uniform1f(this.uniform(entry, "uFrame"), frame.frame);
    gl.uniform3fv(this.uniform(entry, "uCols"), frame.colours);
    gl.uniform1f(this.uniform(entry, "uCount"), frame.count);
    gl.uniform2f(this.uniform(entry, "uFocus"), frame.focus[0], frame.focus[1]);
    gl.uniform1f(this.uniform(entry, "uOutput"), finished ? 1 : 0);
    gl.uniform1f(this.uniform(entry, "uDither"), frame.dither);
    // Every unit gets a texture: the ones this pass reads, the blank one elsewhere, so the target being drawn
    // is never also bound where the program samples it.
    for (const unit of [0, 1, 2]) {
      gl.activeTexture(gl.TEXTURE0 + unit);
      gl.bindTexture(gl.TEXTURE_2D, this.blank);
    }
    for (const [name, texture] of Object.entries(samplers) as [keyof Samplers, WebGLTexture][]) {
      gl.activeTexture(gl.TEXTURE0 + UNITS[name]);
      gl.bindTexture(gl.TEXTURE_2D, texture);
      gl.uniform1i(this.uniform(entry, name), UNITS[name]);
    }
    set?.(entry);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }

  /** A blurred copy of `source` at half its size: down the pyramid with the threshold, then back up. */
  private blur(set: TargetSet, source: Target, frame: Frame, threshold: number, radius: number, effect: EffectProgram): Target {
    if (!set.down || !set.up) {
      set.down = [];
      set.up = [];
      // down to about 10 pixels, so a 4K export glows as wide as the stage does
      for (let w = set.width, h = set.height, i = 0; i < 12; i++) {
        w = Math.max(1, w >> 1);
        h = Math.max(1, h >> 1);
        set.down.push(this.target(w, h));
        set.up.push(this.target(w, h));
        if (Math.min(w, h) < 12) break;
      }
    }
    const [downPass, upPass] = this.blurPasses(effect);
    const down = this.programs.get(passKey(downPass))!;
    const up = this.programs.get(passKey(upPass))!;
    let previous = source;
    set.down.forEach((level, i) => {
      const from = previous;
      this.run(down, level, level.width, level.height, frame, { uSource: from.texture }, (entry) => {
        this.gl.uniform2f(this.uniform(entry, "uTexel"), 1 / from.width, 1 / from.height);
        this.gl.uniform1f(this.uniform(entry, "uThreshold"), i === 0 ? threshold : 0);
        this.gl.uniform1f(this.uniform(entry, "uFromPicture"), i === 0 ? 1 : 0); // light blurs only
      });
      previous = level;
    });
    let low = set.down[set.down.length - 1];
    for (let i = set.down.length - 2; i >= 0; i--) {
      const from = low;
      this.run(up, set.up[i], set.up[i].width, set.up[i].height, frame, { uSource: from.texture, uLevel: set.down[i].texture }, (entry) => {
        this.gl.uniform2f(this.uniform(entry, "uTexel"), 1 / from.width, 1 / from.height);
        this.gl.uniform1f(this.uniform(entry, "uRadius"), radius);
      });
      low = set.up[i];
    }
    return low;
  }

  /**
   * The glyph atlas for ASCII as set, in a frame this tall: drawn the first time a set, cell size and font are
   * asked for. Null while its font is loading (a few seconds at most) or without a 2D canvas.
   */
  private glyphAtlas(setting: EffectSetting, frameHeight: number): Atlas | null {
    const family = glyphFontFamily(this.glyphFontUrl);
    if (family === null) return null;
    const cell = asciiCell(setting.a, frameHeight);
    const set = setting.modes[0] ?? 0;
    const key = `${set}:${cell.width}x${cell.height}:${family}`;
    const kept = this.atlases.get(key);
    if (kept) {
      this.atlases.delete(key); // most recently used last
      this.atlases.set(key, kept);
      return kept;
    }
    const drawn = drawGlyphAtlas(set, cell, family);
    if (!drawn) return null;
    const { gl } = this;
    const texture = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.pixelStorei(gl.UNPACK_COLORSPACE_CONVERSION_WEBGL, gl.NONE);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, drawn.canvas);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    const atlas: Atlas = { texture, count: drawn.count, cell: drawn.cell };
    this.atlases.set(key, atlas);
    for (const [oldKey, old] of this.atlases) {
      if (this.atlases.size <= KEPT_ATLASES) break;
      gl.deleteTexture(old.texture);
      this.atlases.delete(oldKey);
    }
    return atlas;
  }

  /**
   * Draws one frame of `design` on the canvas, resizing it to the request. Returns "waiting" while the design's
   * programs are linking (nothing is drawn; the canvas keeps its picture), "failed" when one can't link, and
   * "lost" while the GPU has dropped the context.
   */
  draw(design: BackgroundDesign, request: FrameRequest): DrawResult {
    const { gl } = this;
    if (gl.isContextLost()) return "lost";
    const ss = request.supersample === 2 ? 2 : 1;
    const needed = this.programsFor(design, ss);
    // Programs asked for just now are read on a later frame, so their link never blocks this one.
    let waiting = false;
    for (const { key, entry } of needed) {
      if (entry.fresh) {
        entry.fresh = false;
        waiting = true;
        continue;
      }
      this.settle(key, entry);
      if (entry.state === "failed") return "failed";
      if (entry.state === "linking") waiting = true;
    }
    if (waiting) return "waiting";

    const look = lookIn(this.catalog, design.look);
    const width = Math.max(1, Math.round(request.width));
    const height = Math.max(1, Math.round(request.height));
    const effects = this.activeEffects(design.effects);
    // ASCII's glyphs are drawn for the final frame's height, once their font is in
    const atlases = new Map<EffectProgram, Atlas>();
    for (const { effect, setting } of effects) {
      if (!effect.glyphs) continue;
      const atlas = this.glyphAtlas(setting, height);
      if (!atlas) return "waiting";
      atlases.set(effect, atlas);
    }
    const W = width * ss;
    const H = height * ss;
    if (this.canvas.width !== width || this.canvas.height !== height) {
      this.canvas.width = width;
      this.canvas.height = height;
    }
    const frame = this.frameValues(design, request);
    const linear = effects.filter(({ effect }) => effect.stage === "linear");
    const display = effects.filter(({ effect }) => effect.stage === "display");
    const flip = Boolean(design.mirror?.[0] || design.mirror?.[1]);
    gl.bindVertexArray(this.vao);

    const hi = this.targetSet(W, H);
    const lo = ss > 1 ? this.targetSet(width, height, hi) : hi;
    let set = hi;
    let current = hi.a;
    let spare = hi.b;
    const swap = () => ([current, spare] = [spare, current]);

    // 1–2. the look (and its pre-pass)
    const lookUniforms = (entry: Program) => {
      gl.uniform1f(this.uniform(entry, "uSize"), design.size);
      gl.uniform1f(this.uniform(entry, "uWarp"), design.warp);
      gl.uniform1f(this.uniform(entry, "uSeed"), design.seed);
      gl.uniform1f(this.uniform(entry, "uExtra"), design.extra);
      gl.uniform1f(this.uniform(entry, "uSupersample"), ss);
      gl.uniform2f(this.uniform(entry, "uFrameSize"), W, H);
    };
    let preTexture: WebGLTexture | undefined;
    if (look.prePass && this.floatTargets) {
      // half size up to 4 MP; above that, full size (half-size terrain showed its texels in a 4K file)
      const k = width * height > 4_000_000 ? 1 : 2;
      const pre = this.prePassTarget(Math.ceil(W / k), Math.ceil((H * look.prePass.height) / k));
      this.run(this.programs.get(lookKey(look, "pre-pass"))!, pre, pre.width, pre.height, frame, {}, lookUniforms);
      preTexture = pre.texture;
    }
    const variant: LookVariant = preTexture ? "with-pre-pass" : "single";
    this.run(this.programs.get(lookKey(look, variant))!, current, W, H, frame, preTexture ? { uPrePass: preTexture } : {}, lookUniforms);

    // 3. linear effects
    const effectPass = (active: ActiveEffect, to: Target | null, finished = to === null) => {
      const { effect, setting } = active;
      const blur = effect.blur && wantsBlur(active) ? effect.blur : null;
      const blurred = blur ? this.blur(set, current, frame, blur.threshold, blur.radius[0] + (blur.radius[1] - blur.radius[0]) * setting.b, effect) : null;
      const atlas = atlases.get(effect);
      const size = to ?? { width, height };
      const samplers: Samplers = { uSource: current.texture, ...(blurred ? { uBlur: blurred.texture } : {}), ...(atlas ? { uGlyphs: atlas.texture } : {}) };
      this.run(this.programs.get(effectKey(effect))!, to, size.width, size.height, frame, samplers, (entry) => {
        gl.uniform1f(this.uniform(entry, "uA"), setting.a);
        gl.uniform1f(this.uniform(entry, "uB"), setting.b);
        const m = setting.modes;
        gl.uniform4f(this.uniform(entry, "uModes"), m[0] ?? 0, m[1] ?? 0, m[2] ?? 0, m[3] ?? 0);
        if (atlas) {
          gl.uniform1f(this.uniform(entry, "uGlyphCount"), atlas.count);
          gl.uniform2f(this.uniform(entry, "uCell"), atlas.cell.width, atlas.cell.height);
        }
      }, finished);
    };
    for (const pass of linear) {
      effectPass(pass, spare);
      swap();
    }

    // 4. supersampling: down to the frame
    if (ss > 1) {
      this.run(this.programs.get(passKey("resolve"))!, lo.a, width, height, frame, { uSource: current.texture });
      set = lo;
      current = lo.a;
      spare = lo.b;
    }

    // 5. tone, 6. display effects, 7. mirror. The last of tone and the display effects draws the finished
    // picture: on the canvas, or with Mirror on into an 8-bit target the flip copies to the canvas as it is.
    const toFlip = flip ? (set.finished ??= this.target(width, height, true)) : null;
    if (display.length === 0) this.run(this.programs.get(passKey("tone"))!, toFlip, width, height, frame, { uSource: current.texture }, undefined, true);
    else {
      this.run(this.programs.get(passKey("tone"))!, spare, width, height, frame, { uSource: current.texture });
      swap();
    }
    display.forEach((pass, i) => {
      const last = i === display.length - 1;
      effectPass(pass, last ? toFlip : spare, last);
      if (!last) swap();
    });
    if (toFlip) {
      this.run(this.programs.get(passKey("flip"))!, null, width, height, frame, { uSource: toFlip.texture }, (entry) => {
        gl.uniform2f(this.uniform(entry, "uMirror"), design.mirror?.[0] ? 1 : 0, design.mirror?.[1] ? 1 : 0);
      });
    }
    return "drawn";
  }

  private frameValues(design: BackgroundDesign, request: FrameRequest): Frame {
    const colours = new Float32Array(18);
    const list = design.colours.length ? design.colours : ["#000000"];
    for (let i = 0; i < 6; i++) colours.set(hexToOklab(list[Math.min(i, list.length - 1)]), i * 3);
    // The shaders' centre is y-up. A mirrored frame draws it on the other side first, so it shows where it was.
    let fx = design.centre[0];
    let fy = -design.centre[1];
    if (design.mirror?.[0]) fx = -fx;
    if (design.mirror?.[1]) fy = -fy;
    return {
      phase: request.phase,
      frame: request.frame ?? 0,
      dither: request.dither ?? 1,
      colours,
      count: Math.min(6, list.length),
      focus: [fx, fy],
    };
  }

  /** Frees everything and gives the context back: for a canvas that has left the page for good. */
  release() {
    const { gl } = this;
    renderers.delete(this.canvas);
    this.canvas.removeEventListener("webglcontextlost", this.onLost as EventListener);
    this.canvas.removeEventListener("webglcontextrestored", this.onRestored as EventListener);
    if (this.warmTimer) {
      if ("idle" in this.warmTimer) cancelIdleCallback(this.warmTimer.idle);
      else clearTimeout(this.warmTimer.timeout);
      this.warmTimer = null;
    }
    this.warmQueue = [];
    this.restoredListeners.clear();
    this.lostListeners.clear();
    if (!gl.isContextLost()) {
      for (const entry of this.programs.values()) {
        gl.deleteProgram(entry.program);
        if (entry.fragment) gl.deleteShader(entry.fragment);
      }
      this.sets.forEach((set) => this.freeSet(set));
      this.free(this.preTarget);
      for (const atlas of this.atlases.values()) gl.deleteTexture(atlas.texture);
      if (this.vertex) gl.deleteShader(this.vertex);
      gl.deleteBuffer(this.triangle);
      gl.deleteVertexArray(this.vao);
      gl.deleteTexture(this.blank);
    }
    this.programs.clear();
    this.sets = [];
    this.preTarget = null;
    this.atlases.clear();
    gl.getExtension("WEBGL_lose_context")?.loseContext();
  }
}
