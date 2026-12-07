// Frame pacing and adaptive resolution: plain logic fed with timestamps, so it is tested without a browser.

/** The frame time we aim for: about 60 frames a second, whatever the screen's own rate. */
export const TARGET_FRAME_MS = 1000 / 60;

/**
 * Draws on whole screen refreshes at about 60 a second: a 120 Hz screen draws every second refresh, 144 Hz every
 * second (72), 90 Hz and 60 Hz every one. Drawing a slow background twice as often only costs battery. The screen's
 * interval is the median of 30 refreshes, measured again every 30, so a window moved to another screen follows it.
 */
export class FramePacer {
  private intervals: number[] = [];
  private previous = 0;
  private count = 0;
  /** Draw on every this-many refreshes. */
  every = 1;

  /** Call on every animation frame; true when this one should draw. */
  tick(now: number): boolean {
    if (this.previous) {
      const interval = now - this.previous;
      if (interval > 4 && interval < 40) {
        this.intervals.push(interval);
        if (this.intervals.length === 30) {
          const median = [...this.intervals].sort((a, b) => a - b)[15];
          this.every = Math.max(1, Math.floor(TARGET_FRAME_MS / median + 0.25));
          this.intervals = [];
        }
      }
    }
    this.previous = now;
    this.count += 1;
    return this.count % this.every === 0;
  }

  /** After a pause the next frame draws at once and timing starts again. */
  reset() {
    this.previous = 0;
    this.count = this.every - 1;
  }
}

/**
 * Frames further apart than this (under about 42 a second) count as slow; closer than FAST_MS (about 48) as
 * smooth. A frame that misses one refresh is slow at 60 Hz (33 ms) and at 120 Hz drawing every second one (25 ms).
 */
export const SLOW_MS = 24;
export const FAST_MS = 21;

/** Smooth seconds before a raise; each raise that soon fails doubles it, up to a minute. */
const RAISE_AFTER_S = 5;
const RAISE_AFTER_MAX_S = 60;
/** A drop within this long of a raise means the raise failed. */
const FAILED_RAISE_MS = 20_000;

/**
 * Lowers the resolution when frames run slow and raises it again when there is room, counted in seconds rather
 * than frames, so a device at 5 frames a second reacts as fast as one at 30. Half a second of slow frames drops
 * the scale by 15% (down to `min`); a smooth frame takes back half its time, so a 60 Hz screen holding 50 frames
 * a second or more keeps its resolution. Five seconds of smooth frames raise it by 0.1. A raise that fails goes
 * back to the scale that held and waits twice as long before the next try, so a stage at the edge doesn't keep
 * sharpening and blurring. After a change it waits a second for the new size to settle.
 */
export class ResolutionGovernor {
  scale = 1;
  private slow = 0;
  private fast = 0;
  private settleUntil = 0;
  private raiseAfter = RAISE_AFTER_S;
  /** The last raise: when, and the scale it left. */
  private raised: { at: number; from: number } | null = null;

  constructor(readonly min = 0.5) {}

  /**
   * Starts (or restarts) watching at `now`: after loading, a hidden tab, a scroll back on screen or a lost context.
   * The first second doesn't count (loading, linking), and raises are tried at the usual pace again.
   */
  start(now: number) {
    this.slow = 0;
    this.fast = 0;
    this.settleUntil = now + 1000;
    this.raiseAfter = RAISE_AFTER_S;
    this.raised = null;
  }

  /** The time between two drawn frames. Returns true when the scale changed. */
  update(intervalMs: number, now: number): boolean {
    if (now < this.settleUntil) return false;
    const seconds = Math.min(intervalMs, 250) / 1000;
    if (intervalMs > SLOW_MS) {
      this.slow += seconds;
      this.fast = 0;
    } else if (intervalMs < FAST_MS) {
      this.fast += seconds;
      this.slow = Math.max(0, this.slow - seconds / 2);
    }
    if (this.slow > 0.5 && this.scale > this.min) {
      const raised = this.raised;
      this.raised = null;
      if (raised && now - raised.at < FAILED_RAISE_MS) {
        this.raiseAfter = Math.min(RAISE_AFTER_MAX_S, this.raiseAfter * 2);
        return this.change(raised.from, now);
      }
      return this.change(Math.max(this.min, this.scale * 0.85), now);
    }
    if (this.fast > this.raiseAfter && this.scale < 1) {
      this.raised = { at: now, from: this.scale };
      return this.change(Math.min(1, this.scale + 0.1), now);
    }
    return false;
  }

  private change(scale: number, now: number) {
    this.scale = Math.round(scale * 100) / 100;
    this.slow = 0;
    this.fast = 0;
    this.settleUntil = now + 1000;
    return true;
  }
}

/** The sharpest a background draws: 2 device pixels per CSS pixel, 1.5 on touch screens (phones, tablets). */
export function dprCap(touch: boolean) {
  return touch ? 1.5 : 2;
}

/**
 * The canvas's drawing size for a CSS box: the device's pixel ratio up to the cap, times the governor's scale,
 * within a pixel budget. When nothing is scaled and the device reports its exact pixel box, that box is used, so
 * the picture lands 1:1 on the screen's pixels.
 */
export function backingSize(
  css: { width: number; height: number },
  options: { dpr: number; cap: number; scale: number; maxPixels: number; devicePixels?: { width: number; height: number } | null },
): [number, number] {
  const ratio = Math.min(options.dpr, options.cap) * options.scale;
  const width = css.width * ratio;
  const height = css.height * ratio;
  const over = (width * height) / options.maxPixels;
  if (over > 1) {
    // rounded down, so the budget holds
    return [Math.max(1, Math.floor(width / Math.sqrt(over))), Math.max(1, Math.floor(height / Math.sqrt(over)))];
  }
  const exact = options.devicePixels;
  if (exact && options.scale === 1 && options.cap >= options.dpr && Math.abs(exact.width - width) < 2 && Math.abs(exact.height - height) < 2) {
    return [Math.max(1, exact.width), Math.max(1, exact.height)];
  }
  return [Math.max(1, Math.round(width)), Math.max(1, Math.round(height))];
}
