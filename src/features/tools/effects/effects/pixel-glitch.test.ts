import { fileURLToPath } from "node:url";
import type { BrowserContext, Page } from "playwright-core";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { bytesOf, type Harness, openHarness } from "../engine/testing/browser";
import { difference, draftMatch, type Rgba, stored } from "../engine/testing/compare";

// The Pixel and Glitch effects of ticket 08, each drawn on the test card at fixed settings and compared with its
// stored result (results/<case>.png; UPDATE_RESULTS=1 writes them again). Runs on SwiftShader in headless Chromium.
// Dither's first kinds are in effects.test.ts with the other effects of ticket 04; the kinds ticket 08 adds are here.

const W = 160, H = 100;
// scale: the card drawn this many times larger, for marks too fine to read on the card itself (glyphs, screen text)
type Case = { name: string; id: string; values?: Record<string, number | string>; tone?: Record<string, number | boolean>; palette?: string; scale?: number };
const CASES: Case[] = [
  { name: "pixel", id: "pixel", values: { detail: 24 } },
  { name: "pixel-few-round-gap", id: "pixel", values: { detail: 30, colours: 4, gap: 0.3, shape: "round" } },
  { name: "pixel-palette-square-gap", id: "pixel", values: { detail: 20, gap: 0.15, paper: "#f2efe6" }, palette: "#1d3557,#e63946,#f1c453" },
  { name: "pixel-inverted", id: "pixel", values: { detail: 24, colours: 6 }, tone: { invert: true, contrast: 1.3 } },
  { name: "dither-blue", id: "dither", values: { method: "blue", detail: 80 } },
  { name: "dither-blue-sized", id: "dither", values: { method: "blue", detail: 30, levels: 4, gap: 0.1, shape: "sized" }, scale: 2 },
  { name: "dither-floyd-sized-light-ink", id: "dither", values: { method: "floyd", detail: 24, levels: 5, gap: 0.3, shape: "sized", ink: "#f4efe2", paper: "#1c2430" }, scale: 2 },
  { name: "dither-eink-floyd", id: "dither", values: { retro: "eink", method: "floyd", detail: 80 } },
  { name: "dither-eink-blue-gap", id: "dither", values: { retro: "eink", method: "blue", detail: 40, gap: 0.2, shape: "sized" }, scale: 2 },
  { name: "dither-sweetie-blue-inverted", id: "dither", values: { retro: "sweetie", method: "blue", detail: 80 }, tone: { invert: true } },
  { name: "led", id: "led", values: { detail: 20 }, scale: 2 },
  { name: "led-square-one-colour", id: "led", values: { detail: 16, shape: "square", size: 1, colour: "ink", off: 0.8 }, scale: 2 },
  { name: "led-small-unlit-inverted", id: "led", values: { detail: 24, size: 0.4, off: 0, paper: "#20242a" }, tone: { invert: true }, scale: 2 },
  { name: "crt", id: "crt", values: { detail: 40 }, scale: 3 },
  { name: "crt-slot-flat", id: "crt", values: { detail: 30, mask: "slot", curve: 0, bloom: 1 }, scale: 3 },
  { name: "crt-mono-white-bezel", id: "crt", values: { detail: 50, colour: "ink", paper: "#f2f0ea", curve: 0.5 }, scale: 2 },
  { name: "crt-fine-plain-inverted", id: "crt", values: { detail: 120, mask: "plain" }, tone: { invert: true }, scale: 2 },
  { name: "jpeg", id: "jpeg", scale: 2 },
  { name: "jpeg-best-quality", id: "jpeg", values: { quality: 1 }, scale: 2 },
  { name: "jpeg-corrupt", id: "jpeg", values: { mode: "corrupt", quality: 0.3, damage: 0.8, seed: 11 }, scale: 2 },
  { name: "jpeg-mosh-inverted", id: "jpeg", values: { mode: "mosh", quality: 0.2, damage: 0.7 }, tone: { invert: true }, scale: 2 },
  { name: "vhs", id: "vhs", scale: 3 },
  { name: "vhs-worn-rec", id: "vhs", values: { track: 1, bleed: 1, noise: 0.9, crease: 1, osd: "rec", seed: 23 }, scale: 3 },
  { name: "vhs-clean-off-inverted", id: "vhs", values: { track: 0, bleed: 0, noise: 0, crease: 0, osd: "off" }, tone: { invert: true }, scale: 2 },
  { name: "glitch", id: "glitch" },
  { name: "glitch-smear-right-tilt", id: "glitch", values: { mode: "smear", dir: "right", angle: 20, low: 0.2, high: 0.8 } },
  { name: "glitch-hue-up-whole", id: "glitch", values: { by: "hue", dir: "up", length: 1, low: 0 } },
  { name: "glitch-inks-left-inverted", id: "glitch", values: { colour: "ink", dir: "left", angle: -30, length: 0.4 }, tone: { invert: true } },
  { name: "stretch", id: "stretch" },
  { name: "stretch-bent-up-point", id: "stretch", values: { dir: "up", aim: "point", at: 0.4, bend: 0.6, bands: 2 } },
  { name: "stretch-slit-right", id: "stretch", values: { mode: "slit", dir: "right", aim: "point", at: 0.5, warp: 0.7, bands: 4, seed: 19 } },
  { name: "stretch-wave-left-inverted", id: "stretch", values: { mode: "wave", dir: "left", aim: "point", at: 0.3 }, tone: { invert: true, contrast: 1.2 } },
  { name: "photocopy", id: "photocopy", scale: 2 },
  { name: "photocopy-many-heavy", id: "photocopy", values: { gens: 5, toner: 0.9, streaks: 1, edges: 1, seed: 31 }, scale: 2 },
  { name: "photocopy-clean-blue-ink", id: "photocopy", values: { toner: 0, streaks: 0, edges: 0, ink: "#1b3a8c", paper: "#fbf7ea" }, tone: { light: 0, contrast: 1.3 }, scale: 2 },
  { name: "dust", id: "dust", scale: 2 },
  { name: "dust-point-up-fine", id: "dust", values: { aim: "point", dir: "up", at: 0.5, size: 0, spread: 1, edge: 0.9, seed: 3 }, scale: 2 },
  { name: "dust-point-left-coarse-inverted", id: "dust", values: { aim: "point", dir: "left", at: 0.6, size: 1, spread: 0.3, edge: 0.2, paper: "#1d1b2a" }, tone: { invert: true }, scale: 2 },
  { name: "burn", id: "burn", scale: 2 },
  { name: "burn-point-bottom-heavy", id: "burn", values: { aim: "point", from: "bottom", at: 0.45, edge: 0.9, char: 1, ember: 1, ash: 1, seed: 12 }, scale: 2 },
  { name: "burn-point-left-quiet-light", id: "burn", values: { aim: "point", from: "left", at: 0.6, edge: 0.2, char: 0.2, ember: 0, ash: 0, paper: "#f4efe4" }, tone: { invert: true }, scale: 2 },
  { name: "voxel", id: "voxel", values: { detail: 30 }, scale: 2 },
  { name: "voxel-tall-few", id: "voxel", values: { detail: 16, height: 1, colours: 5, paper: "#e9e4da" }, scale: 2 },
  { name: "voxel-flat-fine", id: "voxel", values: { detail: 60, height: 0 }, scale: 2 },
  { name: "tracker", id: "tracker", scale: 4 },
  { name: "tracker-cctv-green", id: "tracker", values: { look: "cctv", colour: "green", boxes: 8, sens: 0.8, seed: 21 }, scale: 4 },
  { name: "tracker-minimal-orange-one", id: "tracker", values: { look: "minimal", colour: "orange", boxes: 1, sens: 0.2 }, tone: { invert: true }, scale: 4 },
  { name: "flipdot", id: "flipdot", values: { detail: 24 }, scale: 3 },
  { name: "flipdot-ordered-turning", id: "flipdot", values: { detail: 16, method: "ordered", flip: 0.6, seed: 5 }, scale: 3 },
  { name: "flipdot-two-tone-yellow-inverted", id: "flipdot", values: { detail: 30, method: "threshold", level: 0.4, ink: "#f5c518", ink2: "#24262b", paper: "#121316" }, tone: { invert: true }, scale: 3 },
  { name: "rain", id: "rain", scale: 3 },
  { name: "rain-letters-flat-wide", id: "rain", values: { glyphs: "latin", size: 0.04, depth: 0, tail: 0.3, seed: 9 }, scale: 3 },
  { name: "rain-digits-amber-inverted", id: "rain", values: { glyphs: "digits", density: 1, picture: 0.9, ink: "#e0a23a", ink2: "#fff3d6", paper: "#120a02" }, tone: { invert: true }, scale: 3 },
  { name: "ascii", id: "ascii", scale: 3 },
  { name: "ascii-dense-original-dark", id: "ascii", values: { set: "dense", detail: 70, colour: "image", paper: "#101010", edges: 0.7 }, scale: 3 },
  { name: "ascii-blocks", id: "ascii", values: { set: "blocks", detail: 40, edges: 0 }, scale: 3 },
  { name: "ascii-braille-inverted", id: "ascii", values: { set: "braille", detail: 60, ink: "#e8e4da", paper: "#1b1c20" }, tone: { invert: true }, scale: 3 },
  { name: "ascii-word", id: "ascii", values: { set: "word", word: "Ink!", detail: 36 }, scale: 3 },
];

/** Effects that need float targets: on a device without them they refuse in words, as Paint does. */
const FLOATS_ONLY = ["jpeg"];

const result = (name: string) => fileURLToPath(new URL(`./results/${name}.png`, import.meta.url));
let harness: Harness;

async function draw(c: Case, draft = false, scale = 1, page: Page = harness.page): Promise<Rgba> {
  const width = W * scale, height = H * scale;
  const b64 = await page.evaluate((args) => window.H.effect(args), { id: c.id, values: c.values, tone: c.tone, palette: c.palette, width, height, draft });
  return { width: draft ? width / 2 : width, height: draft ? height / 2 : height, data: bytesOf(b64) };
}

beforeAll(async () => {
  harness = await openHarness();
}, 120_000);
afterAll(() => harness?.close());

/** The harness in a context of its own, on a device without the WebGL extensions `hidden` (a pattern) names (as print.test.ts). */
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

describe("the Pixel and Glitch effects", () => {
  it.each(CASES)("$name draws as stored", async (c) => {
    const actual = await draw(c, false, c.scale);
    const diff = difference(actual, await stored(result(c.name), actual));
    expect(diff.mean, c.name).toBeLessThan(1);
    expect(diff.off, c.name).toBeLessThan(0.005);
    expect(harness.errors).toEqual([]);
  });

  it.each(CASES)("$name gives back every surface it draws with, full and draft", async (c) => {
    for (const draft of [false, true]) {
      const left = await harness.page.evaluate((args) => window.H.leftBehind(args), { id: c.id, values: c.values, tone: c.tone, palette: c.palette, width: W, height: H, draft, post: true });
      expect(left, draft ? "draft" : "full").toBe(0);
    }
  });

  // A draft is the full render made smaller (effects.test.ts says why): each of its pixels lies between the darkest
  // and lightest of the four it stands for.
  it.each([
    ["pixel", { detail: 24 }, 2],
    ["dither", { method: "blue", detail: 40 }, 2],
    ["dither", { method: "blue", detail: 30, gap: 0.1, shape: "sized" }, 4],
    ["dither", { retro: "eink", method: "floyd", detail: 40 }, 2],
    ["led", { detail: 20 }, 4],
    ["led", { detail: 16, shape: "square", colour: "ink" }, 4],
    ["crt", { detail: 40 }, 4],
    ["crt", { detail: 30, mask: "slot", curve: 0 }, 4],
    ["jpeg", {}, 4],
    ["jpeg", { mode: "mosh", damage: 0.7 }, 4],
    ["vhs", {}, 3],
    ["vhs", { track: 1, noise: 0.9, crease: 1, osd: "rec" }, 3],
    ["glitch", {}, 2],
    ["glitch", { mode: "smear", dir: "right", angle: 20 }, 2],
    ["stretch", { dir: "up", aim: "point", at: 0.4, bend: 0.6 }, 2],
    ["stretch", { mode: "slit", dir: "right", aim: "point", at: 0.5, warp: 0.7 }, 2],
    ["photocopy", {}, 2],
    ["photocopy", { gens: 4, toner: 0.9, edges: 1 }, 2],
    ["dust", {}, 2],
    ["dust", { aim: "point", dir: "up", at: 0.5, size: 0 }, 2],
    ["burn", {}, 2],
    ["burn", { aim: "point", from: "bottom", at: 0.45, ember: 1, ash: 1 }, 2],
    ["voxel", { detail: 30 }, 2],
    ["voxel", { detail: 16, height: 1, colours: 5 }, 2],
    ["tracker", {}, 4],
    ["tracker", { look: "cctv", colour: "green", boxes: 8 }, 4],
    ["flipdot", { detail: 24 }, 3],
    ["flipdot", { detail: 16, method: "ordered", flip: 0.6 }, 3],
    ["rain", {}, 3],
    ["rain", { glyphs: "latin", size: 0.04, depth: 0 }, 3],
    ["ascii", {}, 3],
    ["ascii", { set: "word", word: "Ink!", detail: 36 }, 3],
    ["ascii", { set: "braille", detail: 60 }, 3],
  ] as const)("%s's draft is its full render made smaller (%j, the card times %i)", async (id, values, scale) => {
    const full = await draw({ name: id, id, values }, false, scale), draft = await draw({ name: id, id, values }, true, scale);
    expect(draftMatch(draft, full)).toBeGreaterThan(0.99);
  });

  // A device that can't draw into floats, or only into 16-bit ones, takes its own path (Inspora Tools spec,
  // Robustness), and each effect draws much the same there.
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

    const drawable = [...new Map(CASES.map((c) => [c.id, c])).values()].filter((c) => floatTargets !== "none" || !FLOATS_ONLY.includes(c.id));
    it.each(drawable.map((c) => [c.id, c.values ?? {}, c.scale ?? 1] as const))("%s (%j) draws much the same", async (id, values, scale) => {
      const floats = await draw({ name: id, id, values }, false, scale), there = await draw({ name: id, id, values }, false, scale, page);
      expect(difference(there, floats).mean).toBeLessThan(1);
    });

    it.runIf(floatTargets === "none").each(FLOATS_ONLY)("%s says in words that it can't draw here", async (id) => {
      await expect(page.evaluate((args) => window.H.effect(args), { id, width: W, height: H })).rejects.toThrow(/can’t draw/);
    });
  });
});

describe("Dither's kinds from ticket 08", () => {
  it("opens Blue noise on plain cells, not the post's sized dots on a fine gap", async () => {
    const { effectById } = await import("../table");
    const method = effectById("dither")!.settings.find((s) => s.key === "method");
    expect(method?.type === "choice" && method.brings?.blue).toBeUndefined();
  });
});

describe("ASCII's edges on the GPU", () => {
  it.each([
    [40, 12, 0.7, { contrast: 1, light: 0 }],
    [96, 30, 0.9, { contrast: 1.4, light: -0.1 }],
    [160, 50, 0.4, { contrast: 0.8, light: 0.1 }],
  ])("finds the CPU's characters (%i × %i, Edges %f)", async (cols, rows, edges, tone) => {
    const { gpu, cpu } = await harness.page.evaluate((a) => window.H.asciiEdges(...a), [cols, rows, edges, tone] as const);
    expect(gpu).not.toBeNull();
    const lined = cpu.flatMap((c, k) => (c || gpu![k] ? [c === gpu![k]] : [])); // the cells either typed a line in
    expect(lined.length).toBeGreaterThan(20);
    expect(lined.filter(Boolean).length / lined.length).toBeGreaterThan(0.98); // a float rounding may tip a cell
  });
});
