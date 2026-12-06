/*! Inspora Moving Backgrounds: the renderer the editor draws with, for a page of your own. https://www.inspora.design/tools/backgrounds
 * Terms of use: https://www.inspora.design/terms#policy-tool-exports
 *
 * Its shaders use Hash without Sine (hash12, hash22) by David Hoskins, https://www.shadertoy.com/view/4djSRW, under
 * the MIT License:
 *
 * Copyright (c) 2014 David Hoskins.
 *
 * Permission is hereby granted, free of charge, to any person obtaining a copy of this software and associated
 * documentation files (the "Software"), to deal in the Software without restriction, including without limitation
 * the rights to use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies of the Software, and
 * to permit persons to whom the Software is furnished to do so, subject to the following conditions:
 *
 * The above copyright notice and this permission notice shall be included in all copies or substantial portions
 * of the Software.
 *
 * THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO
 * THE WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
 * AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF
 * CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS
 * IN THE SOFTWARE.
 */
import type { EffectProgram, LookProgram } from "../renderer/catalog";
import type { BackgroundDesign } from "../renderer/design";
import { type MountedBackground, mountBackground } from "../renderer/mount";

// The entry of the runtime that exported code carries (scripts/build-tools-bundles.mjs bundles it as the global
// InsporaBackground): the editor's own renderer and player, and none of its looks or effects. Exported code passes
// its design's shaders in, so a page ships only those.

export type PlayOptions = {
  /** The design: its shape, colours, settings, centre, mirror and effects. */
  design: BackgroundDesign;
  /** The shaders of its shape and its effects, the effects in the order they stack. */
  shaders: { look: LookProgram; effects?: readonly EffectProgram[] };
  /** Where in the loop it starts, 0..1. */
  start?: number;
  /** Shows one frame (the start) and never moves. */
  still?: boolean;
  /** Pointer-follow, 0..1 (0 off): the centre leans toward the pointer or a finger. */
  follow?: number;
  /** The sharpest it draws, in device pixels per CSS pixel (never above 2, or 1.5 on touch screens). */
  maxDpr?: number;
  /** The ASCII effect's font file (a data: URL in exported code); without it, glyphs use the system's monospace font. */
  glyphFont?: string;
};

/**
 * Plays the background on the canvas, sized to the canvas's box. It pauses off-screen and in hidden tabs, starts
 * paused for visitors who ask for reduced motion, and lowers its resolution when frames run slow. Null where the
 * browser can't draw WebGL2: whatever is behind the canvas (the CSS still) shows instead.
 */
export function play(canvas: HTMLCanvasElement, options: PlayOptions): MountedBackground | null {
  return mountBackground(canvas, {
    design: options.design,
    catalog: { looks: [options.shaders.look], effects: options.shaders.effects ?? [] },
    start: options.start,
    still: options.still,
    follow: options.follow,
    maxDpr: options.maxDpr,
    glyphFontUrl: options.glyphFont ?? "",
  });
}
