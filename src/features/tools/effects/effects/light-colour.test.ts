import { fileURLToPath } from "node:url";
import type { BrowserContext, Page } from "playwright-core";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { bytesOf, type Harness, openHarness } from "../engine/testing/browser";
import { difference, draftMatch, type Rgba, stored } from "../engine/testing/compare";

// The Light and colour effects of ticket 11, each drawn on the test card at fixed settings and compared with its
// stored result (results/<case>.png; UPDATE_RESULTS=1 writes them again). Runs on SwiftShader in headless Chromium.

const W = 160, H = 100;
type Case = { name: string; id: string; values?: Record<string, number | string>; tone?: Record<string, number | boolean> };
const CASES: Case[] = [
  { name: "film", id: "film" },
  { name: "film-golden-leak", id: "film", values: { stock: "golden", leak: 0.8, seed: 12, halation: 1 } },
  { name: "film-slide-faded", id: "film", values: { stock: "slide", fade: 0.7, halation: 0 }, tone: { light: 0.3, contrast: 1.2 } },
  { name: "film-night-inverted", id: "film", values: { stock: "night", leak: 0.4 }, tone: { invert: true, grain: 1 } },
  { name: "film-bw-no-grain", id: "film", values: { stock: "mono" }, tone: { grain: 0, light: -0.3 } },
  { name: "infrared", id: "infrared" },
  { name: "infrared-pink", id: "infrared", values: { hue: 1, amount: 0.7 }, tone: { contrast: 1.3 } },
  { name: "infrared-night", id: "infrared", values: { mode: "night", scope: 0.8 } },
  { name: "infrared-xray", id: "infrared", values: { mode: "xray" } },
  { name: "infrared-solar-inverted", id: "infrared", values: { mode: "solar", amount: 0.8 }, tone: { invert: true } },
  { name: "thermal", id: "thermal" },
  { name: "thermal-white-coarse", id: "thermal", values: { map: "white", detail: 24, edges: 0 }, tone: { contrast: 1.4 } },
  { name: "thermal-inks-sensor-inverted", id: "thermal", values: { map: "inks", detail: 24, edges: 1, scan: 1, ink: "#2f9e6a", ink2: "#f4f1a0", paper: "#101830" }, tone: { invert: true, light: 0.1 } },
  { name: "veil", id: "veil" },
  { name: "veil-lights-black", id: "veil", values: { where: "light", dots: "black", reach: 0.7, size: 1, detail: 40 } },
  { name: "veil-fade-image", id: "veil", values: { where: "fade", dots: "image", reach: 0.6, blur: 1, detail: 40 }, tone: { contrast: 1.3 } },
  { name: "veil-all-inverted", id: "veil", values: { where: "all", size: 0.4, blur: 0 }, tone: { invert: true } },
  { name: "palette", id: "palette" },
  { name: "palette-chips-hue", id: "palette", values: { layout: "chips", colours: 8, codes: "rgb", order: "hue" } },
  { name: "palette-bands-light", id: "palette", values: { layout: "bands", colours: 4, codes: "none", order: "light", margin: 0, ink: "#f0e8d8", paper: "#1a1a1a" }, tone: { contrast: 1.3 } },
  { name: "plate", id: "plate" },
  { name: "plate-ambrotype-warm-aged", id: "plate", values: { kind: "ambrotype", edge: 1, focus: 1, age: 1, warm: 1, seed: 23 } },
  { name: "plate-daguerreotype-cool", id: "plate", values: { kind: "daguerreotype", age: 0.8, warm: 0, focus: 0 }, tone: { contrast: 1.3, light: 0.1 } },
  { name: "plate-tintype-clean-inverted", id: "plate", values: { edge: 0, age: 0, focus: 0.2 }, tone: { invert: true } },
  { name: "wind", id: "wind" },
  { name: "wind-diagonal-strong", id: "wind", values: { angle: 35, amount: 1, length: 0.9, thresh: 0.1, streaks: 1, dim: 0.5, seed: 30 } },
  { name: "wind-up-even-inverted", id: "wind", values: { angle: -90, streaks: 0, length: 0.3 }, tone: { invert: true, contrast: 1.2 } },
  { name: "light", id: "light" },
  { name: "light-rays-point-cool", id: "light", values: { aim: "point", cx: 0.2, cy: 0.1, length: 1, tint: "cool", thresh: 0.2 } },
  { name: "light-stars", id: "light", values: { mode: "star", amount: 1, thresh: 0.3 } },
  { name: "light-streaks-white", id: "light", values: { mode: "streak", tint: "white", length: 0.3 }, tone: { invert: true } },
  { name: "light-bokeh", id: "light", values: { mode: "bokeh", length: 0.8, seed: 3, thresh: 0.2 } },
  { name: "light-bloom", id: "light", values: { mode: "bloom", tint: "white" } },
  { name: "light-bloom-dispersed", id: "light", values: { mode: "bloom", disperse: 1, length: 1, amount: 0.9 }, tone: { contrast: 1.2 } },
  { name: "fog", id: "fog" },
  { name: "fog-thick-drifted", id: "fog", values: { amount: 1, cover: 0.8, smoke: 1, shine: 1, size: 0.8, angle: -30, drift: 0.7, seed: 11 } },
  { name: "fog-thin-inverted", id: "fog", values: { cover: 0.2, smoke: 0, shine: 0 }, tone: { invert: true, contrast: 1.2 } },
  { name: "photogram", id: "photogram" },
  { name: "photogram-dense-veins", id: "photogram", values: { cells: 1, veins: 1, edges: 1, layers: 6, seed: 21 } },
  { name: "photogram-plain-silhouette", id: "photogram", values: { cells: 0, edges: 0, layers: 1, dust: 0 }, tone: { contrast: 1.3 } },
  { name: "photogram-dusty", id: "photogram", values: { dust: 1, cells: 0.4 }, tone: { light: 0.2 } },
  { name: "heatglow", id: "heatglow" },
  { name: "heatglow-solid-dark", id: "heatglow", values: { fill: "solid", subject: "dark", size: 1, hot: 0.2, outer: 1 } },
  { name: "heatglow-tone-inverted", id: "heatglow", values: { fill: "tone", inner: 1, contour: 1, size: 0.4 }, tone: { invert: true, contrast: 1.2 } },
  { name: "heatglow-dots-light", id: "heatglow", values: { fill: "dots", subject: "light", size: 0.9, outer: 0.2 } },
  { name: "depthscan", id: "depthscan" },
  { name: "depthscan-near-wide", id: "depthscan", values: { at: 0.75, width: 1, trail: 1, lens: 1, dim: 0.6, seed: 30 } },
  { name: "depthscan-light-inverted", id: "depthscan", values: { depth: "light", at: 0.5, lens: 0 }, tone: { invert: true } },
  { name: "depthscan-height", id: "depthscan", values: { depth: "height", at: 0.4, width: 0.2, trail: 0 }, tone: { contrast: 1.3 } },
];

const result = (name: string) => fileURLToPath(new URL(`./results/${name}.png`, import.meta.url));
let harness: Harness;

async function draw(c: Case, draft = false, scale = 1, page: Page = harness.page): Promise<Rgba> {
  const width = W * scale, height = H * scale;
  const b64 = await page.evaluate((args) => window.H.effect(args), { id: c.id, values: c.values, tone: c.tone, width, height, draft });
  return { width: draft ? width / 2 : width, height: draft ? height / 2 : height, data: bytesOf(b64) };
}

beforeAll(async () => {
  harness = await openHarness();
}, 120_000);
afterAll(() => harness?.close());

/** The harness in a context of its own, on a device without the WebGL extensions `hidden` (a pattern) names. */
async function openDevice(hidden: string): Promise<{ context: BrowserContext; page: Page }> {
  const context = await harness.page.context().browser()!.newContext(), page = await context.newPage();
  await page.addInitScript((pattern: string) => {
    const named = new RegExp(pattern), get = WebGL2RenderingContext.prototype.getExtension as (this: WebGL2RenderingContext, name: string) => unknown;
    WebGL2RenderingContext.prototype.getExtension = function (this: WebGL2RenderingContext, name: string) {
      return named.test(name) ? null : get.call(this, name);
    } as WebGL2RenderingContext["getExtension"];
  }, hidden);
  await page.goto(`${harness.url}/`);
  await page.waitForFunction(() => "H" in window);
  return { context, page };
}

describe("the Light and colour effects", () => {
  it.each(CASES)("$name draws as stored", async (c) => {
    const actual = await draw(c);
    const diff = difference(actual, await stored(result(c.name), actual));
    expect(diff.mean, c.name).toBeLessThan(1);
    expect(diff.off, c.name).toBeLessThan(0.005);
    expect(harness.errors).toEqual([]);
  });

  it.each(CASES)("$name gives back every surface it draws with, full and draft", async (c) => {
    for (const draft of [false, true]) {
      const left = await harness.page.evaluate((args) => window.H.leftBehind(args), { id: c.id, values: c.values, tone: c.tone, width: W, height: H, draft, post: true });
      expect(left, draft ? "draft" : "full").toBe(0);
    }
  });

  // A device that draws into 16-bit floats, or can't draw into floats at all, takes the 16-bit or the 8-bit path
  // (Inspora Tools spec, Robustness), and each effect draws much the same there
  describe.each([
    { device: "can't draw into floats", hidden: "^EXT_color_buffer_(half_)?float$", floatTargets: "none" },
    { device: "draws into 16-bit floats only", hidden: "^EXT_color_buffer_float$", floatTargets: "16f" },
  ])("on a device that $device", ({ hidden, floatTargets }) => {
    let context: BrowserContext, page: Page;
    beforeAll(async () => {
      ({ context, page } = await openDevice(hidden));
    }, 120_000);
    afterAll(() => context?.close());

    it("takes that path", async () => {
      expect((await page.evaluate(() => window.H.facts())).floatTargets).toBe(floatTargets);
    });

    it.each([
      ["film", {}],
      ["film", { stock: "night", halation: 1, leak: 1 }],
      ["infrared", {}],
      ["infrared", { mode: "night" }],
      ["infrared", { mode: "xray" }],
      ["thermal", {}],
      ["thermal", { edges: 1, scan: 1, detail: 30 }],
      ["veil", {}],
      ["veil", { where: "light", dots: "image", reach: 1 }],
      ["palette", { layout: "bands" }],
      ["palette", { layout: "chips" }],
      ["plate", {}],
      ["plate", { kind: "daguerreotype", age: 1 }],
      ["wind", {}],
      ["wind", { angle: 120, thresh: 0 }],
      ["light", {}],
      ["light", { mode: "star" }],
      ["light", { mode: "bloom", disperse: 1 }],
      ["fog", {}],
      ["fog", { cover: 1, shine: 1 }],
      ["photogram", {}],
      ["photogram", { cells: 1, veins: 1, edges: 1, dust: 1 }],
      ["heatglow", {}],
      ["heatglow", { fill: "tone", outer: 1 }],
      ["depthscan", {}],
      ["depthscan", { at: 0.7, lens: 1, width: 1 }],
    ] as const)("%s (%j) draws much the same", async (id, values) => {
      const floats = await draw({ name: id, id, values }, false, 2), there = await draw({ name: id, id, values }, false, 2, page);
      expect(difference(there, floats).mean).toBeLessThan(1);
    });
  });

  // a draft is the full render made smaller (see effects.test.ts)
  it.each([
    ["film", {}, 4],
    ["film", { stock: "golden", leak: 1, halation: 1 }, 4],
    ["film", { stock: "mono" }, 2],
    ["infrared", {}, 2],
    ["infrared", { mode: "night", scope: 1 }, 4],
    ["infrared", { mode: "xray" }, 4],
    ["infrared", { mode: "solar" }, 2],
    ["thermal", {}, 4],
    ["thermal", { edges: 1, scan: 1, detail: 30 }, 4],
    ["thermal", { map: "white", edges: 0, detail: 320 }, 2],
    ["veil", {}, 4],
    ["veil", { where: "light", dots: "black", reach: 0.8, size: 1 }, 4],
    ["veil", { where: "all", dots: "image", detail: 320 }, 2],
    ["palette", {}, 4],
    ["palette", { layout: "chips", colours: 8 }, 4],
    ["palette", { layout: "bands" }, 2],
    ["plate", {}, 4],
    ["plate", { kind: "ambrotype", edge: 1, focus: 1, age: 1 }, 4],
    ["plate", { kind: "daguerreotype", age: 1 }, 2],
    ["wind", {}, 4],
    ["wind", { angle: 35, amount: 1, thresh: 0, streaks: 1 }, 4],
    ["wind", { angle: 180 }, 2],
    ["light", {}, 4],
    ["light", { mode: "streak" }, 4],
    ["light", { mode: "bokeh" }, 4],
    ["light", { mode: "bloom", disperse: 1 }, 2],
    ["fog", {}, 4],
    ["fog", { cover: 0.9, smoke: 1, shine: 1 }, 4],
    ["fog", { drift: 1 }, 2],
    ["photogram", {}, 4],
    ["photogram", { cells: 1, veins: 1, edges: 1, layers: 6 }, 4],
    ["photogram", { dust: 1, cells: 0 }, 2],
    ["heatglow", {}, 4],
    ["heatglow", { fill: "solid", size: 1, outer: 1 }, 4],
    ["heatglow", { fill: "tone" }, 2],
    ["depthscan", {}, 4],
    ["depthscan", { at: 0.7, lens: 1, width: 1, trail: 1 }, 4],
    ["depthscan", { depth: "dark" }, 2],
  ] as const)("%s's draft is its full render made smaller (%j, the card times %i)", async (id, values, scale) => {
    const full = await draw({ name: id, id, values }, false, scale), draft = await draw({ name: id, id, values }, true, scale);
    expect(draftMatch(draft, full)).toBeGreaterThan(0.99);
  });
});
