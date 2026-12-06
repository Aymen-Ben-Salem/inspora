/*! Inspora Moving Backgrounds: the embed page's player. https://www.inspora.design/tools/backgrounds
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
import { decodeDesign } from "../code/link";
import { cssStill } from "../export/css-still";
import { DEFAULT_PRESET, presetDesign } from "../presets";
import type { BackgroundDesign } from "../renderer/design";
import { type MountedBackground, mountBackground } from "../renderer/mount";
import { SITE_CATALOG } from "../renderer/site-catalog";
import { embedRequest } from "./embed-request";

// The embed page's script (/tools/backgrounds/embed, served without inline script): one live background, full
// screen, from the long-link code in the address's hash. It is a file of its own so the page's policy can allow
// scripts from the site only. Without WebGL2, or while the shaders link, the design's CSS still shows; a code that
// can't be read shows the default design, as the editor does.

const canvas = document.querySelector("canvas");
let mounted: MountedBackground | null = null;
let options: string | null = null;

function designFor(code: string | null): BackgroundDesign {
  return (code ? decodeDesign(code) : null) ?? presetDesign(DEFAULT_PRESET);
}

function show() {
  const request = embedRequest(location.hash, location.search);
  const design = designFor(request.code);
  // under the canvas while it links, and all there is without WebGL2
  document.documentElement.style.background = cssStill(design);
  const asked = JSON.stringify([request.still, request.maxDpr, request.at]);
  if (options !== null && asked !== options) return location.reload(); // new options: start again with them
  if (mounted) return mounted.set(design);
  options = asked;
  if (!canvas) return;
  mounted = mountBackground(canvas, { design, catalog: SITE_CATALOG, start: request.at ?? 0, still: request.still, maxDpr: request.maxDpr });
  if (!mounted) canvas.remove();
}

show();
addEventListener("hashchange", show);
