import type { Catalog } from "./catalog";
import { TAU, type BackgroundDesign } from "./design";
import { BackgroundPlayer, type PlayerStatus } from "./player";
import { supportsWebGL2 } from "./renderer";

// A background on a page of its own, with no framework: exported code (HTML, React) and the embed page play a
// design with this. It is the player the editor's stage runs, with what a page needs around it: where the loop
// starts, a still frame, pointer-follow, a sharpness cap, a canvas hidden while its shaders fail (the CSS still
// behind it shows), and a new canvas when the GPU never gives a dropped context back.

export type MountOptions = {
  design: BackgroundDesign;
  /** The looks and effects it can draw: in exported code, the design's own. */
  catalog: Catalog;
  /** Where in the loop it starts, 0..1. */
  start?: number;
  /** Shows one frame (the start) and never moves. */
  still?: boolean;
  /** Pointer-follow, 0..1 (0 off): the centre leans toward the pointer or a finger, up to 60% of the way. */
  follow?: number;
  /** The sharpest it draws, in device pixels per CSS pixel (never above 2, or 1.5 on touch screens). */
  maxDpr?: number;
  /** The ASCII effect's font file; an empty string draws its glyphs in the system's monospace font. */
  glyphFontUrl?: string;
  /** Called when what the canvas shows changes. */
  onStatus?: (status: PlayerStatus) => void;
};

export type MountedBackground = {
  /** The canvas it draws on (a new one, in the old one's place, after the GPU lost the first for good). */
  readonly canvas: HTMLCanvasElement;
  play(): void;
  pause(): void;
  /** Jumps to a point in the loop, 0..1. */
  seek(at: number): void;
  /** Shows another design drawn from the same catalog. */
  set(design: BackgroundDesign): void;
  /** Stops drawing; everything is freed once the canvas has left the page. */
  stop(): void;
};

/** How long a dropped context may stay away before the canvas is replaced (a browser may never give it back). */
const LOST_FOR_GOOD_MS = 3000;

/** Plays `options.design` on the canvas. Null where WebGL2 is missing: whatever is behind the canvas shows. */
export function mountBackground(canvas: HTMLCanvasElement, options: MountOptions): MountedBackground | null {
  if (!supportsWebGL2()) return null;
  let design = options.design;
  let current = canvas;
  let player: BackgroundPlayer | null = null;
  // play() or pause() once called (a still starts paused); until then the player decides (reduced motion pauses)
  let choice: boolean | null = options.still ? false : null;
  let stopped = false;
  let lostTimer: ReturnType<typeof setTimeout> | undefined;

  const onStatus = (status: PlayerStatus) => {
    clearTimeout(lostTimer);
    // a shader that can't link leaves the canvas empty: hidden, so the CSS still behind it shows
    current.style.visibility = status === "failed" ? "hidden" : "";
    if (status === "lost") lostTimer = setTimeout(replaceCanvas, LOST_FOR_GOOD_MS);
    options.onStatus?.(status);
  };

  const attach = (target: HTMLCanvasElement, phase: number) => {
    const attached = BackgroundPlayer.attach(target, design, { catalog: options.catalog, maxDpr: options.maxDpr, glyphFontUrl: options.glyphFontUrl, onStatus });
    if (!attached) return null;
    attached.seek(phase);
    attached.setFollow({ strength: options.follow ?? 0, touch: true });
    // without a choice made, the player starts paused when the visitor asks for reduced motion
    if (options.still) attached.pause();
    return attached;
  };

  // A context lost for good can't come back on its canvas: a fresh canvas takes its place and carries on.
  function replaceCanvas() {
    if (stopped || !player || !current.isConnected) return;
    const phase = player.phase;
    const fresh = current.cloneNode(false) as HTMLCanvasElement;
    fresh.style.visibility = "";
    current.replaceWith(fresh);
    player.detach();
    current = fresh;
    player = attach(fresh, phase);
    if (player && choice !== null) {
      if (choice) player.play();
      else player.pause();
    }
  }

  player = attach(canvas, (options.start ?? 0) * TAU);
  if (!player) return null;

  return {
    get canvas() {
      return current;
    },
    play() {
      choice = true;
      player?.play();
    },
    pause() {
      choice = false;
      player?.pause();
    },
    seek(at: number) {
      player?.seek(at * TAU);
    },
    set(next: BackgroundDesign) {
      design = next;
      player?.set(next);
    },
    stop() {
      stopped = true;
      clearTimeout(lostTimer);
      player?.detach();
      player = null;
    },
  };
}
