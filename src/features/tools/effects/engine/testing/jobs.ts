import { type Blend, CENTRED, DEFAULT_MASK, type Framing, type Mask, newLayer, type TextBlock } from "../../design";
import type { RenderJob } from "../protocol";
import type { Quality } from "../schedule";
import { CARD } from "./card";
import { LOOK_DEFAULTS } from "../../text/look";

// Designs for the engine's tests, written short: a layer is its effect and what differs from its defaults. Shared by
// the GPU tests' page and the Safari check's page, so both draw exactly the same jobs.

export type LayerSpec = { effect: string; values?: Record<string, number | string>; blend?: Blend; opacity?: number; hidden?: boolean; mask?: Partial<Mask> };
export type JobSpec = { layers: LayerSpec[]; width: number; height: number; quality?: Quality; pixels?: boolean; timed?: boolean; texts?: Partial<TextBlock>[]; framing?: Framing };

/** A text block for a test: centred, in the text fonts' DM Mono, and what differs. */
export const textOf = (text: Partial<TextBlock>, i: number): TextBlock => ({
  id: `t${i}`,
  ...LOOK_DEFAULTS,
  text: "HH",
  font: "dmmono",
  weight: 400,
  size: 0.4,
  spacing: 0,
  line: 1,
  align: "center",
  rotate: 0,
  opacity: 1,
  colour: "#ff0000",
  x: 0.5,
  y: 0.5,
  width: 0.8,
  placement: "over",
  ...text,
});

export const jobOf = (spec: JobSpec): RenderJob => ({
  quality: spec.quality ?? "full",
  width: spec.width,
  height: spec.height,
  framing: spec.framing ?? CENTRED,
  pixels: spec.pixels,
  timed: spec.timed,
  texts: spec.texts?.map(textOf),
  layers: spec.layers.map((l) => {
    const layer = newLayer(l.effect);
    return { ...layer, effect: l.effect, values: { ...layer.values, ...l.values }, blend: l.blend ?? "source-over", opacity: l.opacity ?? 1, hidden: l.hidden ?? false, mask: { ...DEFAULT_MASK, ...l.mask } };
  }),
});

/**
 * What the Safari check draws on the test card and compares with Chromium's results (engine.test.ts stores them in
 * results/safari/): each effect at its defaults (Halftone and Dither coarser, so their cells are pixels wide on the
 * card), kinds that take other paths, and a stack with a blend and a mask.
 */
export const SAFARI_CASES: readonly { name: string; layers: LayerSpec[] }[] = [
  { name: "halftone", layers: [{ effect: "halftone", values: { detail: 40 } }] },
  { name: "halftone-square-original", layers: [{ effect: "halftone", values: { shape: "square", colour: "image", angle: 15, detail: 40 } }] },
  { name: "dither", layers: [{ effect: "dither", values: { detail: 50 } }] },
  { name: "dither-gameboy-atkinson", layers: [{ effect: "dither", values: { retro: "gameboy", method: "atkinson", detail: 80 } }] },
  { name: "paint", layers: [{ effect: "paint" }] },
  { name: "paint-water", layers: [{ effect: "paint", values: { medium: "water", wet: 0.9 } }] },
  { name: "glass", layers: [{ effect: "reeded" }] },
  { name: "glass-brick", layers: [{ effect: "reeded", values: { glass: "brick", ribs: 12, depth: 0.6 } }] },
  { name: "glass-frosted", layers: [{ effect: "reeded", values: { glass: "frosted", ribs: 12, depth: 0.6 } }] },
  { name: "focus", layers: [{ effect: "focus" }] },
  { name: "focus-radial", layers: [{ effect: "focus", values: { shape: "radial", amount: 1 } }] },
  // ticket 18: these upload their drawings as canvases (straight alpha), where Safari has read bitmaps back differently
  { name: "plate", layers: [{ effect: "plate" }] },
  { name: "photogram", layers: [{ effect: "photogram" }] },
  { name: "palette", layers: [{ effect: "palette" }] },
  { name: "vhs", layers: [{ effect: "vhs" }] },
  { name: "tracker", layers: [{ effect: "tracker" }] },
  { name: "stack", layers: [{ effect: "dither", values: { detail: 50 } }, { effect: "reeded", values: { ribs: 12 }, blend: "multiply", opacity: 0.8 }, { effect: "halftone", blend: "screen", mask: { kind: "spot" } }] },
];

/** The size the Safari cases are drawn at: the test card's. */
export const SAFARI_SIZE = { width: CARD.width, height: CARD.height } as const;
