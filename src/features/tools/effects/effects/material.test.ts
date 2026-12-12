import { fileURLToPath } from "node:url";
import type { BrowserContext, Page } from "playwright-core";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { bytesOf, type Harness, openHarness } from "../engine/testing/browser";
import { difference, draftMatch, type Rgba, stored } from "../engine/testing/compare";

// The Material effects of ticket 12, each drawn on the test card at fixed settings and compared with its stored
// result (results/<case>.png; UPDATE_RESULTS=1 writes them again). Runs on SwiftShader in headless Chromium.

const W = 160, H = 100;
type Values = Record<string, number | string>;
type Case = { name: string; id: string; values?: Values; tone?: Record<string, number | boolean> };
const CASES: Case[] = [
  { name: "embroidery", id: "embroidery" },
  { name: "embroidery-fine-few-threads", id: "embroidery", values: { detail: 120, colours: 4, sheen: 1 } },
  { name: "embroidery-coarse-many-threads", id: "embroidery", values: { detail: 24, colours: 20, sheen: 0 }, tone: { contrast: 1.3 } },
  { name: "bricks", id: "bricks" },
  { name: "bricks-beads-few", id: "bricks", values: { mode: "beads", detail: 30, colours: 5 } },
  { name: "bricks-domes-contrast", id: "bricks", values: { mode: "domes", detail: 20 }, tone: { contrast: 1.3 } },
  { name: "stitch", id: "stitch" },
  { name: "stitch-coarse-dark-cloth", id: "stitch", values: { detail: 24, colours: 6, paper: "#1d2230" } },
  { name: "stitch-palette-inverted", id: "stitch", values: { detail: 40, pal: "#d9480f,#2b8a3e,#1864ab,#f8f0e3" }, tone: { invert: true } },
  { name: "knit", id: "knit" },
  { name: "knit-rib-coarse", id: "knit", values: { kind: "rib", detail: 20, colours: 5, fuzz: 1, seed: 12 } },
  { name: "knit-fine-no-fuzz", id: "knit", values: { detail: 90, fuzz: 0, paper: "#e8e0d0" }, tone: { contrast: 1.3 } },
  { name: "chrome", id: "chrome" },
  { name: "chrome-gold-melted-deep", id: "chrome", values: { metal: "gold", melt: 1, depth: 1, keep: 0 } },
  { name: "chrome-holo-kept", id: "chrome", values: { metal: "holo", keep: 1, melt: 0 }, tone: { contrast: 1.3, light: 0.1 } },
  { name: "chrome-black", id: "chrome", values: { metal: "black", depth: 0.1 } },
  { name: "holo", id: "holo" },
  { name: "holo-lines-all", id: "holo", values: { pattern: "lines", where: "all", tilt: 0.8, sparkle: 1, seed: 21 } },
  { name: "holo-ice-shadows", id: "holo", values: { pattern: "ice", where: "dark", amount: 1, scale: 0.2 } },
  { name: "holo-strips-inverted", id: "holo", values: { pattern: "strips", scale: 0.9 }, tone: { invert: true } },
  { name: "holo-film", id: "holo", values: { pattern: "film", amount: 0.28, where: "all", sparkle: 0 } },
  { name: "holo-oil", id: "holo", values: { pattern: "oil", amount: 0.8, where: "all", sparkle: 0, tilt: 0.6 } },
  { name: "paper", id: "paper" },
  { name: "paper-folded-no-margin", id: "paper", values: { fold: "folded", creases: 5, margin: 0, light: 40, seed: 3 } },
  { name: "paper-wrinkled-deep", id: "paper", values: { fold: "wrinkled", cells: 30, depth: 1, margin: 0.6 } },
  { name: "paper-flat-inverted", id: "paper", values: { depth: 0, cells: 4 }, tone: { invert: true } },
  { name: "cutout", id: "cutout" },
  { name: "cutout-torn-deep", id: "cutout", values: { edge: "torn", depth: 1, light: 45, seed: 5 } },
  { name: "cutout-inks-few", id: "cutout", values: { colour: "inks", ink: "#3a1f4a", paper: "#f6e7c8", layers: 3, smooth: 1 } },
  { name: "cutout-many-flat", id: "cutout", values: { layers: 8, smooth: 0, depth: 0 }, tone: { contrast: 1.4, light: -0.1 } },
  { name: "perler", id: "perler" },
  { name: "perler-hex-trail", id: "perler", values: { grid: "hex", iron: "trail", ironed: 0.5, border: 2, detail: 24, seed: 3 } },
  { name: "perler-kit-patches", id: "perler", values: { beads: "kit", iron: "patches", ironed: 0.6, detail: 30 } },
  { name: "perler-palette-loose-inverted", id: "perler", values: { beads: "perler", ironed: 0, border: 0, detail: 16 }, tone: { invert: true, contrast: 1.3 } },
  { name: "perler-melted", id: "perler", values: { grid: "hex", iron: "even", ironed: 1, detail: 20 } },
  { name: "mosaic", id: "mosaic" },
  { name: "mosaic-squares-wide-gap", id: "mosaic", values: { shape: "square", gap: 0.3, relief: 1, detail: 20, paper: "#3a3530" } },
  { name: "mosaic-penny-palette", id: "mosaic", values: { shape: "penny", detail: 16, pal: "#1b3a5c,#e8c547,#c8553d,#f4efe6,#2e6b4f" } },
  { name: "mosaic-triangles-seamless-inverted", id: "mosaic", values: { shape: "tri", gap: 0, relief: 0, colours: 6 }, tone: { invert: true } },
  { name: "felt", id: "felt" },
  { name: "felt-simplified-board", id: "felt", values: { simplify: 0.8, ground: "paper", paper: "#2f4a6b", texture: 1, fibres: 0.8 } },
  { name: "felt-all-felt-fuzzy", id: "felt", values: { ground: "felt", fuzz: 1, scale: 1, seed: 12 } },
  { name: "felt-flat-inverted", id: "felt", values: { texture: 0, fibres: 0, fuzz: 0 }, tone: { invert: true, contrast: 1.3 } },
  { name: "flow", id: "flow" },
  { name: "flow-melt", id: "flow", values: { kind: "melt", amount: 0.5, at: 0.3, detail: 0.8 } },
  { name: "flow-comb-angled", id: "flow", values: { kind: "comb", amount: 0.4, angle: 30, scale: 0.3 } },
  { name: "flow-swirl", id: "flow", values: { kind: "swirl", amount: 0.3 } },
  { name: "flow-swirl-flat-inverted", id: "flow", values: { kind: "swirl", amount: 0.5, depth: 0, detail: 1, seed: 3 }, tone: { invert: true } },
  { name: "flow-marble-strong", id: "flow", values: { amount: 0.6, scale: 0.2, detail: 1 }, tone: { contrast: 1.3 } },
  { name: "sequin", id: "sequin" },
  { name: "sequin-gold-large-shiny", id: "sequin", values: { size: 9, finish: "gold", shine: 1 } },
  { name: "sequin-picture-sewn-all-over", id: "sequin", values: { finish: "picture", backdrop: "sequin", simplify: 0, seed: 3 } },
  { name: "sequin-aurora-ground-few", id: "sequin", values: { finish: "aurora", backdrop: "ground", paper: "#2f4a6b", colours: 5 }, tone: { contrast: 1.3 } },
];

/** Settings each device path draws much the same with. */
const DEVICE: [string, Values][] = [
  ["embroidery", {}],
  ["embroidery", { detail: 120, colours: 4 }],
  ["bricks", {}],
  ["bricks", { mode: "domes" }],
  ["stitch", {}],
  ["stitch", { detail: 30, paper: "#1d2230" }],
  ["knit", {}],
  ["knit", { kind: "rib", detail: 30 }],
  ["chrome", {}],
  ["chrome", { metal: "holo", depth: 1 }],
  ["holo", {}],
  ["holo", { pattern: "film", amount: 1, where: "all", sparkle: 0 }],
  ["holo", { pattern: "oil", amount: 0.8, where: "all", sparkle: 0 }],
  ["paper", {}],
  ["paper", { fold: "folded", depth: 1 }],
  ["cutout", {}],
  ["cutout", { edge: "torn", colour: "inks" }],
  ["perler", {}],
  ["perler", { grid: "hex", iron: "trail", ironed: 0.5 }],
  ["mosaic", {}],
  ["mosaic", { shape: "tri", relief: 1 }],
  ["felt", {}],
  ["felt", { simplify: 0.8, fibres: 1 }],
  ["flow", {}],
  ["flow", { kind: "swirl", amount: 0.3 }],
  ["sequin", {}],
  ["sequin", { finish: "silver", size: 8 }],
];

/** Settings whose draft is the full render made smaller, on the card times the given scale. */
const DRAFTS: [string, Values, number][] = [
  ["embroidery", {}, 4],
  ["embroidery", { detail: 140, colours: 6, sheen: 1 }, 4],
  ["embroidery", { detail: 30 }, 2],
  ["bricks", {}, 4],
  ["bricks", { mode: "beads", detail: 90 }, 4],
  ["bricks", { mode: "domes" }, 2],
  ["stitch", {}, 4],
  ["stitch", { detail: 140, colours: 20 }, 4],
  ["stitch", { detail: 30, paper: "#1d2230" }, 2],
  ["knit", {}, 4],
  ["knit", { kind: "rib", detail: 120, fuzz: 1 }, 4],
  ["knit", { detail: 24 }, 2],
  ["chrome", {}, 4],
  ["chrome", { metal: "copper", melt: 1, depth: 1 }, 4],
  ["chrome", { metal: "holo", keep: 0 }, 2],
  ["holo", {}, 4],
  ["holo", { pattern: "ice", sparkle: 1 }, 4],
  ["holo", { pattern: "film", amount: 1, where: "all", sparkle: 0 }, 4],
  ["holo", { pattern: "oil", amount: 0.8, where: "all", sparkle: 0 }, 2],
  ["paper", {}, 4],
  ["paper", { fold: "folded", creases: 6, depth: 1 }, 4],
  ["paper", { fold: "wrinkled", margin: 0 }, 2],
  ["cutout", {}, 4],
  ["cutout", { edge: "torn", depth: 1 }, 4],
  ["cutout", { layers: 3, colour: "inks" }, 2],
  ["perler", {}, 4],
  ["perler", { grid: "hex", iron: "trail", ironed: 0.5, detail: 30 }, 4],
  ["perler", { beads: "kit", iron: "patches", ironed: 0.7 }, 2],
  ["mosaic", {}, 4],
  ["mosaic", { shape: "square", gap: 0.2, relief: 1 }, 4],
  ["mosaic", { shape: "penny" }, 2],
  ["mosaic", { shape: "tri", gap: 0 }, 2],
  ["felt", {}, 4],
  ["felt", { simplify: 0.8, ground: "felt", fuzz: 1 }, 4],
  ["felt", { ground: "paper", fibres: 0 }, 2],
  ["flow", {}, 4],
  ["flow", { kind: "melt", amount: 0.5 }, 4],
  ["flow", { kind: "comb", amount: 0.4 }, 2],
  ["flow", { kind: "swirl", amount: 0.3 }, 4],
  ["sequin", {}, 4],
  ["sequin", { size: 8, finish: "aurora" }, 4],
  ["sequin", { simplify: 0 }, 2],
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

describe("the Material effects", () => {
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

    it.each(DEVICE)("%s (%j) draws much the same", async (id, values) => {
      const floats = await draw({ name: id, id, values }, false, 2), there = await draw({ name: id, id, values }, false, 2, page);
      expect(difference(there, floats).mean).toBeLessThan(1);
    });
  });

  // a draft is the full render made smaller (see effects.test.ts)
  it.each(DRAFTS)("%s's draft is its full render made smaller (%j, the card times %i)", async (id, values, scale) => {
    const full = await draw({ name: id, id, values }, false, scale), draft = await draw({ name: id, id, values }, true, scale);
    expect(draftMatch(draft, full)).toBeGreaterThan(0.99);
  });
});
