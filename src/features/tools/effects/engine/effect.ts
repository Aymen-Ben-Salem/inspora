import type { VectorArt } from "../export/svg";
import type { LayerValues } from "../presets/types";
import type { Colours } from "./colour";
import type { Gpu, Surface } from "./gpu/gpu";
import type { Source } from "./gpu/passes";

// The effect interface: what every one of the 80 effects is written against. An effect module's default export is an
// Effect; its settings, kinds, colour roles and defaults are its row in the effects table (table.ts), so the module
// holds only how it draws. Everything else (picking the source, drafts, caching, the tone pass, compositing, freeing
// memory between renders) is the engine's.
//
// An effect is pure: the same input draws the same picture, on any device, in the editor, an export or a test. It
// never reads the page, the clock or Math.random (randomness comes from `seed` through engine/random.ts and its GLSL
// twins), and it draws only through the Gpu it is given (ADR 0001: WebGL2 in the engine's worker; the CPU only for
// serial work, such as error diffusion, on small grids). Type is the exception, since WebGL can't set it: an effect
// that sets type draws it on a 2D canvas in the worker, in the effects' own font (helpers/fonts.ts), and hands it to
// the Gpu as an image.

/** A size in pixels. */
export type Size = { readonly width: number; readonly height: number };

export type EffectInput = {
  /**
   * What the effect works on: the picture through the frame, or, for an effect that keeps the picture's own colours
   * at Normal over other layers, the layers under it. Read it with sample() (gpu/passes.ts) or readGrid()
   * (helpers/read.ts), which take care of the frame and of averaging down.
   */
  readonly source: Source;
  /** The size it draws at: the full size, or about half of it for a draft while a control is dragged. */
  readonly size: Size;
  /**
   * The full render's size. Lay everything out at this size (grids, line widths, noise scales), then draw at `size`:
   * a draft is then the full render made smaller, not a different picture. A grid finer than a draft's own pixels may
   * be laid out at those pixels instead, as Paint's is, and a smooth field such as a glow may be laid out coarser by
   * the same factor as the draft is smaller, as Stained glass's bloom is, if the draft still passes the made-smaller
   * test (effects/effects.test.ts).
   */
  readonly full: Size;
  /** The layer's settings: every key of the effect's table row, each a number in its range or one of its options. */
  readonly values: LayerValues;
  readonly colours: Colours;
  /**
   * Contrast, Light and Invert, which each effect applies as it reads the picture. `invert` is already false for an
   * effect whose table row says Invert changes nothing.
   */
  readonly tone: { readonly contrast: number; readonly light: number; readonly invert: boolean };
  /**
   * The layer's Grain, 0..1. Only an effect that draws its own grain (`ownGrain`, Film) reads it; for every other
   * effect the tone pass draws it.
   */
  readonly grain: number;
  /** The layer's seed: the same seed draws the same marks. */
  readonly seed: number;
  /**
   * For an effect whose layout takes long on the CPU (String art's thread, Stipple's dots): call it between steps of
   * that work with how far it has got, 0..1. It lets a newer request or a Cancel in, and throws once the render is
   * dropped, so call it only before making any surface. Absent where nothing waits on the render (the tests).
   */
  readonly checkpoint?: (progress: number) => Promise<void>;
};

export type Effect = {
  /**
   * Draws the layer: a new rgba8 surface of `input.size`, opaque, which the engine owns from then on. Give back every
   * other surface the effect made (gpu.release), so nothing outlives the render but what gpu.kept holds among the
   * spare ones.
   */
  render(gpu: Gpu, input: EffectInput): Promise<Surface> | Surface;
  /** Every fragment shader it draws with, its helpers' included, built ahead of its first render (gpu.prepare). */
  readonly shaders: readonly string[];
  /** It draws its own grain (Film), from `input.grain`: the tone pass leaves Grain to it. */
  readonly ownGrain?: boolean;
  /**
   * The marks it draws as a vector, laid out at `input.full` (which `input.size` equals): the very marks `render`
   * draws, for the SVG export. Only an effect whose table row lists "svg" among its `files` has one.
   */
  vector?(gpu: Gpu, input: EffectInput): Promise<VectorArt> | VectorArt;
  /** What it types, as plain text a row a line, for the TXT export: only an effect whose row lists "txt" (ASCII). */
  text?(gpu: Gpu, input: EffectInput): Promise<string> | string;
};

/** A number setting's value (the engine has checked it against the table). */
export const num = (values: LayerValues, key: string): number => Number(values[key]);
/** A choice setting's value. */
export const choice = (values: LayerValues, key: string): string => String(values[key]);
