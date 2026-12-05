import type { EffectSetting } from "../effects/types";
import type { LookId } from "../looks/types";

/** Seconds one loop takes at speed 1. A loop at speed s takes LOOP_SECONDS / s. */
export const LOOP_SECONDS = 12;
export const TAU = Math.PI * 2;

/** What the renderer draws: one background design. Ticket 06's editor state maps onto this. */
export type BackgroundDesign = {
  look: LookId;
  /** 2–6 hex colours; the first is the ground for most looks. */
  colours: readonly string[];
  /** Size, 0.5..2. */
  size: number;
  /** Warp, 0..1. */
  warp: number;
  /** Speed, 0..2: loops per 12 seconds. */
  speed: number;
  /** The look's own setting, 0..1. */
  extra: number;
  /** The arrangement (Rearrange): a small whole number. */
  seed: number;
  /** The centre, -1..1 across the frame, x to the right and y downwards, as on the screen. */
  centre: readonly [number, number];
  /** Turn the finished picture over left–right, top–bottom. */
  mirror?: readonly [boolean, boolean];
  /** Effects on, in any order: the renderer stacks them in the effects list's order. */
  effects?: readonly EffectSetting[];
};

/** One frame to draw. */
export type FrameRequest = {
  /** The picture's size in pixels; the canvas is resized to it. */
  width: number;
  height: number;
  /** Where in the loop: 0..2π. Passed to the shaders as given, so 2π draws the end of the loop. */
  phase: number;
  /** A frame counter for grain and dither; it should change every frame. */
  frame?: number;
  /** 2 draws the look and the linear effects at twice the size and averages them down (exports). */
  supersample?: 1 | 2;
  /** The dither on the finished picture, in 8-bit steps: 1 normally, more for a JPG. 0 turns it off. */
  dither?: number;
};

/** What a draw did: drew; is waiting for its programs to link; can't (they failed); or the GPU dropped the context. */
export type DrawResult = "drawn" | "waiting" | "failed" | "lost";
