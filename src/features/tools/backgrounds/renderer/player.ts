import { changesEveryFrame, type EffectModule } from "../effects";
import { LOOKS } from "../looks";
import { LOOP_SECONDS, TAU, type BackgroundDesign, type DrawResult } from "./design";
import { BackgroundRenderer } from "./renderer";
import { FramePacer, ResolutionGovernor, backingSize, dprCap } from "./pacing";

// Plays a design on a canvas on the page: sizes the canvas to its box (device pixels up to a cap), advances the
// loop, paces frames to about 60 a second, lowers the resolution when frames run slow, and stops drawing when
// the canvas is off-screen, the tab is hidden, or nothing moves (grain moves on a still loop). With reduced
// motion it starts paused.
//
// attach() and detach() follow a React effect: the canvas keeps its player (and its context) while it is on
// the page, even when the effect stops and starts again (a page Next keeps hidden for Back, Strict Mode); a
// detach once the canvas has left the page frees everything.

export type PlayerStatus = "waiting" | "drawing" | "failed" | "lost";

export type PlayerOptions = {
  /** Called when what the canvas shows changes: linking, drawing, a shader that failed, a lost context. */
  onStatus?: (status: PlayerStatus) => void;
  /** Most pixels to draw, whatever the box: 4.2 MP by default. */
  maxPixels?: number;
  /** Lower the resolution when frames run slow (on by default). */
  adaptive?: boolean;
  /** Start paused when the visitor asks for reduced motion (on by default). */
  respectReducedMotion?: boolean;
  /** Link every other look in idle time, so switching later draws at once (the editor). */
  warmOtherLooks?: boolean;
  /** The effects list to draw with, fixed when the canvas first attaches: the improved effects sheet passes its own. */
  effects?: readonly EffectModule[];
};

export type PlayerStats = {
  /** Frames drawn since the player was made. */
  frames: number;
  /** The adaptive resolution's scale, 0.5..1. */
  scale: number;
  width: number;
  height: number;
  status: PlayerStatus;
  playing: boolean;
  /** Where in the loop, 0..2π. */
  phase: number;
};

const players = new WeakMap<HTMLCanvasElement, BackgroundPlayer>();

export class BackgroundPlayer {
  private readonly canvas: HTMLCanvasElement;
  private readonly renderer: BackgroundRenderer;
  private design: BackgroundDesign;
  private options: PlayerOptions = {};
  private active = false;
  private raf = 0;
  private last = 0;
  private dirty = true;
  private wantsPlay: boolean | null = null; // null until someone presses play or pause
  private reducedMotion = false;
  private visible = true;
  private onScreen = true;
  private css = { width: 0, height: 0 };
  private devicePixels: { width: number; height: number } | null = null;
  private touch = false;
  private readonly pacer = new FramePacer();
  private readonly governor = new ResolutionGovernor();
  private resize: ResizeObserver | null = null;
  private seen: IntersectionObserver | null = null;
  private stopListening: (() => void)[] = [];
  private status: PlayerStatus = "waiting";
  private frames = 0;
  private frameCounter = 0;
  private size: [number, number] = [0, 0];
  /** Where in the loop, 0..2π. */
  phase = 0;

  private constructor(canvas: HTMLCanvasElement, renderer: BackgroundRenderer, design: BackgroundDesign) {
    this.canvas = canvas;
    this.renderer = renderer;
    this.design = design;
  }

  /**
   * Starts playing `design` on the canvas, or picks up the canvas's player where it stopped. Null when the
   * browser can't draw WebGL2: show the CSS fallback instead.
   */
  static attach(canvas: HTMLCanvasElement, design: BackgroundDesign, options: PlayerOptions = {}): BackgroundPlayer | null {
    let player = players.get(canvas);
    if (!player) {
      const renderer = BackgroundRenderer.create(canvas, { effects: options.effects });
      if (!renderer) return null;
      player = new BackgroundPlayer(canvas, renderer, design);
      players.set(canvas, player);
      if (options.warmOtherLooks) renderer.warm(LOOKS.filter((look) => look.id !== design.look));
    }
    player.start(design, options);
    return player;
  }

  private start(design: BackgroundDesign, options: PlayerOptions) {
    this.design = design;
    this.options = options;
    this.dirty = true;
    if (this.active) return this.schedule();
    this.active = true;
    this.reducedMotion = (options.respectReducedMotion ?? true) && matchMedia("(prefers-reduced-motion: reduce)").matches;
    this.touch = matchMedia("(pointer: coarse)").matches;
    this.visible = !document.hidden;
    document.addEventListener("visibilitychange", this.onVisibility);
    this.resize = new ResizeObserver(this.onResize);
    try {
      this.resize.observe(this.canvas, { box: "device-pixel-content-box" });
    } catch {
      this.resize.observe(this.canvas); // Safari has no device-pixel box: CSS size × ratio
    }
    this.seen = new IntersectionObserver((entries) => {
      const onScreen = entries[entries.length - 1].isIntersecting;
      if (onScreen && !this.onScreen) this.resume();
      this.onScreen = onScreen;
      this.schedule();
    });
    this.seen.observe(this.canvas);
    this.stopListening = [
      this.renderer.onContextLost(() => this.report("lost")),
      this.renderer.onContextRestored(() => this.resume()),
    ];
    this.resume();
  }

  /** Stops drawing and listening. The canvas keeps its context while it is on the page; off it, all is freed. */
  detach() {
    this.active = false;
    if (this.raf) cancelAnimationFrame(this.raf);
    this.raf = 0;
    this.last = 0;
    document.removeEventListener("visibilitychange", this.onVisibility);
    this.resize?.disconnect();
    this.seen?.disconnect();
    this.resize = null;
    this.seen = null;
    this.stopListening.forEach((stop) => stop());
    this.stopListening = [];
    if (!this.canvas.isConnected) {
      players.delete(this.canvas);
      this.renderer.release();
    }
  }

  /** Shows another design (or the same one changed); it draws on the next frame. */
  set(design: BackgroundDesign) {
    this.design = design;
    this.dirty = true;
    this.schedule();
  }

  get playing(): boolean {
    return this.wantsPlay ?? !this.reducedMotion;
  }

  play() {
    this.wantsPlay = true;
    this.resume();
  }

  pause() {
    this.wantsPlay = false;
  }

  /** Jumps to a point in the loop, 0..2π, and draws it. */
  seek(phase: number) {
    this.phase = ((phase % TAU) + TAU) % TAU;
    this.dirty = true;
    this.schedule();
  }

  stats(): PlayerStats {
    return { frames: this.frames, scale: this.governor.scale, width: this.size[0], height: this.size[1], status: this.status, playing: this.playing, phase: this.phase };
  }

  /** Draw again from here, timing afresh: after a start, a hidden tab, a scroll back on screen or a lost context. */
  private resume() {
    this.last = 0;
    this.pacer.reset();
    this.governor.start(performance.now());
    this.dirty = true;
    this.schedule();
  }

  private readonly onVisibility = () => {
    this.visible = !document.hidden;
    if (this.visible) this.resume();
  };

  private readonly onResize = (entries: ResizeObserverEntry[]) => {
    const entry = entries[entries.length - 1];
    const box = entry.contentBoxSize?.[0];
    const device = entry.devicePixelContentBoxSize?.[0];
    this.css = box ? { width: box.inlineSize, height: box.blockSize } : { width: this.canvas.clientWidth, height: this.canvas.clientHeight };
    this.devicePixels = device ? { width: device.inlineSize, height: device.blockSize } : null;
    // Drawn in the next frame, not here: resizing a canvas clears it, and a cleared frame would flash.
    this.dirty = true;
    this.schedule();
  };

  /** Whether frames keep coming: the loop moves, or an effect changes every frame (grain) even on a still loop. */
  private moving() {
    return this.playing && (this.design.speed > 0 || changesEveryFrame(this.design.effects));
  }

  private schedule() {
    if (this.raf || !this.active) return;
    if (!this.visible || !this.onScreen || this.renderer.lost || !this.css.width || !this.css.height) return;
    if (this.moving() || this.dirty) this.raf = requestAnimationFrame(this.tick);
  }

  private readonly tick = (now: number) => {
    this.raf = 0;
    if (!this.active) return;
    if (!this.pacer.tick(now) && !this.dirty) return this.schedule();
    const interval = this.last ? now - this.last : 0;
    this.last = now;
    if (this.moving()) {
      this.phase = (this.phase + (Math.min(interval, 100) / 1000) * this.design.speed * (TAU / LOOP_SECONDS)) % TAU;
      if (interval && (this.options.adaptive ?? true)) this.governor.update(interval, now);
    }
    this.frameCounter = (this.frameCounter + 1) % 100_000; // grain seeds stay precise in float32
    const [width, height] = backingSize(this.css, {
      dpr: window.devicePixelRatio || 1,
      cap: dprCap(this.touch),
      scale: this.governor.scale,
      maxPixels: this.options.maxPixels ?? 4_200_000,
      devicePixels: this.devicePixels,
    });
    const result = this.renderer.draw(this.design, { width, height, phase: this.phase, frame: this.frameCounter });
    this.report(result);
    if (result === "drawn") {
      this.frames += 1;
      this.size = [width, height];
    }
    this.dirty = result === "waiting";
    this.schedule();
  };

  private report(result: DrawResult) {
    const status: PlayerStatus = result === "drawn" ? "drawing" : result;
    if (status === this.status) return;
    this.status = status;
    this.options.onStatus?.(status);
  }
}
