import { LOOP_SECONDS, TAU } from "../renderer/design";

// A clip of whole loops. Every look repeats after LOOP_SECONDS of its clock at speed 1, so a clip holding whole
// loops ends where it starts and plays round without a seam. Speed sets how long one loop takes (Folio's 0.4 makes
// a 30-second loop); more loops are offered while the clip stays within a minute.

/** Clips stay within this long when they can (one loop always counts, however long). */
export const LONGEST_CLIP_SECONDS = 60;
/** The most loops a clip offers. */
export const MAX_LOOPS = 4;

/** How long one loop takes at this speed, in seconds (speed above 0). */
export const loopSeconds = (speed: number) => LOOP_SECONDS / speed;

/** The loop counts a clip offers at this speed: one always, more while the whole clip stays within a minute. */
export function loopCounts(speed: number): number[] {
  if (!(speed > 0)) return [];
  const loop = loopSeconds(speed);
  const counts = [1];
  for (let n = 2; n <= MAX_LOOPS && n * loop <= LONGEST_CLIP_SECONDS + 1e-9; n++) counts.push(n);
  return counts;
}

/**
 * The frames of a clip: `loops` whole loops at `fps`, starting at `start` (0..2π, where the stage is). The frame
 * count is the nearest whole number, and the loop is spread evenly over it, so the frame after the last is the
 * first again; the clip's length is within half a frame of loops × 12 s ÷ speed.
 */
export type ClipPlan = {
  fps: number;
  loops: number;
  frames: number;
  /** The clip's length: frames ÷ fps. */
  seconds: number;
  start: number;
  /** How far each frame moves along the loop, in radians. */
  step: number;
};

export function clipPlan(speed: number, loops: number, fps: number, start = 0): ClipPlan {
  const frames = Math.max(2, Math.round(loops * loopSeconds(speed) * fps));
  return { fps, loops, frames, seconds: frames / fps, start, step: (TAU * loops) / frames };
}

/** Where in the loop frame `index` is, 0..2π. An index below 0 counts back from the clip's end (a pre-roll). */
export function framePhase(plan: ClipPlan, index: number): number {
  const phase = (plan.start + plan.step * index) % TAU;
  return phase < 0 ? phase + TAU : phase;
}

/** When frame `index` starts, in microseconds (WebCodecs' clock): whole microseconds that never drift. */
export const frameTimestamp = (plan: Pick<ClipPlan, "fps">, index: number) => Math.round((index * 1e6) / plan.fps);

/** How long frame `index` lasts, in microseconds: the gap to the next frame's start. */
export const frameDuration = (plan: Pick<ClipPlan, "fps">, index: number) => frameTimestamp(plan, index + 1) - frameTimestamp(plan, index);

/**
 * A GIF's frame delays in hundredths of a second (the only unit GIF has). At 15 fps a frame lasts 6⅔: the delays
 * run 7, 7, 6, so every three frames take exactly a fifth of a second and the clip keeps its length.
 */
export function gifDelays(frames: number, fps: number): number[] {
  const at = (i: number) => Math.round((i * 100) / fps);
  return Array.from({ length: frames }, (_, i) => at(i + 1) - at(i));
}

/**
 * The counter the renderer seeds grain and the dither with. They are new noise every frame, which a video spends
 * its bits on, so above 30 fps each lasts two frames (film's grain changes 24 times a second).
 */
export const noiseFrame = (fps: number, index: number) => (fps > 30 ? Math.floor(index / 2) : index);
