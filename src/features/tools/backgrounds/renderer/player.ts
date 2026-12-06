import type { Catalog } from "./catalog";
import { LOOP_SECONDS, TAU, type BackgroundDesign, type DrawResult } from "./design";
import { BackgroundRenderer } from "./renderer";
import { FramePacer, ResolutionGovernor, backingSize, dprCap } from "./pacing";

// Plays a design on a canvas on the page: sizes the canvas to its box (device pixels up to a cap), advances the
// loop, paces frames to about 60 a second, lowers the resolution when frames run slow, and stops drawing when
// the canvas is off-screen, the tab is hidden, or nothing moves (grain moves on a still loop). With reduced
// motion it starts paused. It can follow the pointer: the centre eases part of the way toward it.
//
// attach() and detach() follow a React effect: the canvas keeps its player (and its context) while it is on
// the page, even when the effect stops and starts again (a page Next keeps hidden for Back, Strict Mode); a
// detach once the canvas has left the page frees everything.

export type PlayerStatus = "waiting" | "drawing" | "failed" | "lost";

export type PlayerOptions = {
  /** The looks and effects it can draw (see catalog.ts); read when the canvas gets its player. */
  catalog: Catalog;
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
  /** The sharpest it draws, in device pixels per CSS pixel: never above the usual cap (2, or 1.5 on touch). */
  maxDpr?: number;
  /** Where the ASCII effect's font is, when not the site's own copy (exported code embeds it). */
  glyphFontUrl?: string;
};

/**
 * Pointer-follow: how the centre moves toward the pointer. A setting of the page the background is on, not of the
 * design, so links and saved designs don't carry it.
 */
export type FollowSettings = {
  /** 0..1: at 1 the centre moves 60% of the way to the pointer; 0 is off. */
  strength: number;
  /** Only while the pointer is over the canvas; off it, the centre eases home (the editor's stage). */
  inside?: boolean;
  /** Follow a finger too (on by default). */
  touch?: boolean;
};

/** At full strength the centre moves this share of the way to the pointer. */
const FOLLOW_PULL = 0.6;
/** How quickly the followed centre catches up, per second (it closes 1 - e^-6 of the gap in one). */
const FOLLOW_EASE = 6;

export type PlayerStats = {
  /** Frames drawn since the player was made. */
  frames: number;
  /** The adaptive resolution's scale, 0.5..1. */
  scale: number;
  width: number;
  height: number;
  status: PlayerStatus;
  playing: boolean;
};

const players = new WeakMap<HTMLCanvasElement, BackgroundPlayer>();

export class BackgroundPlayer {
  private readonly canvas: HTMLCanvasElement;
  private readonly renderer: BackgroundRenderer;
  private design: BackgroundDesign;
  private options: Omit<PlayerOptions, "catalog"> = {};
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
  private afterDraw: (() => void)[] = [];
  private follow: Required<FollowSettings> = { strength: 0, inside: false, touch: true };
  /** The pointer as the centre follows it (-1..1, y down), eased toward `aim`; `weight` eases in and out the same way. */
  private pointer: [number, number] = [0, 0];
  private aim: [number, number] = [0, 0];
  private weight = 0;
  private weightAim = 0;
  private settling = false;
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
  static attach(canvas: HTMLCanvasElement, design: BackgroundDesign, options: PlayerOptions): BackgroundPlayer | null {
    let player = players.get(canvas);
    if (!player) {
      const renderer = BackgroundRenderer.create(canvas, { catalog: options.catalog, glyphFontUrl: options.glyphFontUrl });
      if (!renderer) return null;
      player = new BackgroundPlayer(canvas, renderer, design);
      players.set(canvas, player);
      if (options.warmOtherLooks) renderer.warm(renderer.catalog.looks.filter((look) => look.id !== design.look));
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
    // the canvas usually sits behind the content, so the page's pointer moves are read, not the canvas's own
    window.addEventListener("pointermove", this.onPointer, { passive: true });
    document.addEventListener("pointerout", this.onPointerOut);
    window.addEventListener("blur", this.goHome);
    this.stopListening = [
      this.renderer.onContextLost(() => this.report("lost")),
      this.renderer.onContextRestored(() => this.resume()),
      () => {
        window.removeEventListener("pointermove", this.onPointer);
        document.removeEventListener("pointerout", this.onPointerOut);
        window.removeEventListener("blur", this.goHome);
      },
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

  /**
   * Follows the pointer at this strength (0 turns it off and puts the centre back at once: the editor does while
   * the centre is dragged).
   */
  setFollow(settings: FollowSettings) {
    const strength = Math.max(0, Math.min(1, settings.strength || 0));
    this.follow = { strength, inside: settings.inside ?? false, touch: settings.touch ?? true };
    if (!strength) {
      this.weight = this.weightAim = 0;
      this.settling = false;
      this.dirty = true;
      this.schedule();
    }
  }

  /** Calls `callback` once the next frame has drawn (a design just set shows; its programs may take a moment). */
  whenDrawn(callback: () => void) {
    this.afterDraw.push(callback);
    this.dirty = true;
    this.schedule();
  }

  /**
   * Draws the frame on screen again, now, and copies it into a 2D canvas (a crossfade's cover): read in the same
   * task, the drawing is still there. False when nothing could be drawn.
   */
  capture(target: HTMLCanvasElement): boolean {
    const [width, height] = this.size;
    if (!width || !height || this.renderer.lost) return false;
    if (this.renderer.draw(this.shownDesign(), { width, height, phase: this.phase, frame: this.frameCounter }) !== "drawn") return false;
    const g = target.getContext("2d");
    if (!g) return false;
    if (target.width !== width || target.height !== height) Object.assign(target, { width, height });
    g.drawImage(this.canvas, 0, 0);
    return true;
  }

  /** Jumps to a point in the loop, 0..2π, and draws it. */
  seek(phase: number) {
    this.phase = ((phase % TAU) + TAU) % TAU;
    this.dirty = true;
    this.schedule();
  }

  stats(): PlayerStats {
    return { frames: this.frames, scale: this.governor.scale, width: this.size[0], height: this.size[1], status: this.status, playing: this.playing };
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

  private aimAt(x: number, y: number, weight: number) {
    this.aim = [x, y];
    this.weightAim = weight;
    // arriving: start from the centre, so nothing jumps
    if (!this.weight && weight) this.pointer = [this.design.centre[0], this.design.centre[1]];
    this.settling = true;
    this.schedule();
  }

  private readonly onPointer = (event: PointerEvent) => {
    if (!this.follow.strength) return;
    // a mouse drag is someone selecting or dragging, not pointing
    if ((event.pointerType === "mouse" && event.buttons) || (event.pointerType === "touch" && !this.follow.touch)) return;
    const rect = this.canvas.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    const x = ((event.clientX - rect.left) / rect.width) * 2 - 1;
    const y = ((event.clientY - rect.top) / rect.height) * 2 - 1;
    if (this.follow.inside && (Math.abs(x) > 1 || Math.abs(y) > 1)) {
      if (this.weightAim) this.aimAt(this.aim[0], this.aim[1], 0); // off the canvas: back to the centre
      return;
    }
    this.aimAt(Math.max(-1, Math.min(1, x)), Math.max(-1, Math.min(1, y)), 1);
  };

  /** The pointer left the window: back to the centre. */
  private readonly onPointerOut = (event: PointerEvent) => {
    if (!event.relatedTarget) this.goHome();
  };

  private readonly goHome = () => {
    if (this.follow.strength && this.weightAim) this.aimAt(this.aim[0], this.aim[1], 0);
  };

  /** The design as it shows now: its centre part of the way to the pointer while following. */
  private shownDesign(): BackgroundDesign {
    const pull = this.follow.strength * FOLLOW_PULL * this.weight;
    if (pull <= 0) return this.design;
    const [cx, cy] = this.design.centre;
    return { ...this.design, centre: [cx + (this.pointer[0] - cx) * pull, cy + (this.pointer[1] - cy) * pull] };
  }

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

  /**
   * Whether frames keep coming: the loop moves, an effect changes every frame (grain) even on a still loop, or the
   * centre is still easing toward the pointer.
   */
  private moving() {
    return this.playing && (this.design.speed > 0 || this.settling || this.renderer.changesEveryFrame(this.design.effects));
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
      const seconds = Math.min(interval, 100) / 1000;
      this.phase = (this.phase + seconds * this.design.speed * (TAU / LOOP_SECONDS)) % TAU;
      if (interval && (this.options.adaptive ?? true)) this.governor.update(interval, now);
      if (this.settling) this.ease(seconds);
    }
    this.frameCounter = (this.frameCounter + 1) % 100_000; // grain seeds stay precise in float32
    const [width, height] = backingSize(this.css, {
      dpr: window.devicePixelRatio || 1,
      cap: Math.min(dprCap(this.touch), this.options.maxDpr ?? Infinity),
      scale: this.governor.scale,
      maxPixels: this.options.maxPixels ?? 4_200_000,
      devicePixels: this.devicePixels,
    });
    const result = this.renderer.draw(this.shownDesign(), { width, height, phase: this.phase, frame: this.frameCounter });
    this.report(result);
    if (result === "drawn") {
      this.frames += 1;
      this.size = [width, height];
      this.afterDraw.splice(0).forEach((callback) => callback());
    }
    this.dirty = result === "waiting";
    this.schedule();
  };

  /** Eases the followed pointer and its weight toward their aims. */
  private ease(seconds: number) {
    const step = 1 - Math.exp(-seconds * FOLLOW_EASE);
    this.pointer = [this.pointer[0] + (this.aim[0] - this.pointer[0]) * step, this.pointer[1] + (this.aim[1] - this.pointer[1]) * step];
    this.weight += (this.weightAim - this.weight) * step;
    const gap = Math.abs(this.aim[0] - this.pointer[0]) + Math.abs(this.aim[1] - this.pointer[1]) + Math.abs(this.weightAim - this.weight);
    if (gap < 1e-3) {
      this.pointer = [this.aim[0], this.aim[1]];
      this.weight = this.weightAim;
      this.settling = false;
    }
  }

  private report(result: DrawResult) {
    const status: PlayerStatus = result === "drawn" ? "drawing" : result;
    if (status === this.status) return;
    this.status = status;
    this.options.onStatus?.(status);
  }
}
