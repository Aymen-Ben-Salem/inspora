import { fileURLToPath } from "node:url";
import type { BrowserContext, Page } from "playwright-core";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { bytesOf, type Harness, openHarness } from "../engine/testing/browser";
import { difference, draftMatch, type Rgba, stored } from "../engine/testing/compare";

// The Print effects of ticket 07, each drawn on the test card at fixed settings and compared with its stored result
// (results/<case>.png; UPDATE_RESULTS=1 writes them again). Runs on SwiftShader in headless Chromium. Halftone's own
// cases are in effects.test.ts with the other effects of ticket 04.

const W = 160, H = 100;
// scale: the card drawn this many times larger, for marks too fine to read on the card itself (Typewriter's letters)
type Case = { name: string; id: string; values?: Record<string, number | string>; tone?: Record<string, number | boolean>; palette?: string; scale?: number };
const CASES: Case[] = [
  { name: "mezzotint", id: "mezzotint", values: { detail: 160 } },
  { name: "mezzotint-grain", id: "mezzotint", values: { detail: 120, style: "grain" } },
  { name: "mezzotint-stroke-inverted", id: "mezzotint", values: { detail: 140, style: "stroke" }, tone: { invert: true } },
  { name: "riso", id: "riso", values: { detail: 40 } },
  { name: "riso-inks-shift", id: "riso", values: { detail: 30, shift: 1, ink: "#ffe800", ink2: "#3255a4" }, tone: { contrast: 1.3 } },
  { name: "riso-inverted", id: "riso", values: { detail: 40 }, tone: { invert: true } },
  { name: "newsprint", id: "newsprint", values: { detail: 40 } },
  { name: "newsprint-square-shift", id: "newsprint", values: { detail: 30, shape: "square", shift: 0.8 } },
  { name: "newsprint-dark-paper", id: "newsprint", values: { detail: 40, paper: "#101418", ink: "#f2efe6" } },
  { name: "newsprint-inverted", id: "newsprint", values: { detail: 40 }, tone: { invert: true } },
  { name: "duotone", id: "duotone" },
  { name: "duotone-brushed-inverted", id: "duotone", values: { edge: "brushed" }, tone: { invert: true, contrast: 1 } },
  { name: "duotone-palette", id: "duotone", values: { ink: "#2a0f3c" }, palette: "#ffd27a,#e0567a,#7a3f9c" },
  { name: "duotone-light-ink", id: "duotone", values: { ink: "#f3e9d2", paper: "#13294b", edge: "brushed" } },
  { name: "banknote", id: "banknote", values: { detail: 60 } },
  { name: "banknote-flat", id: "banknote", values: { detail: 45, angle: 30, wave: 0, bend: 0, cross: 1, rosette: 1, tint: 1 }, tone: { contrast: 1, light: 0.1 } },
  { name: "gooey", id: "gooey", values: { detail: 30 } },
  { name: "gooey-original-melted", id: "gooey", values: { detail: 24, colour: "image", goo: 1, size: 1.3, rough: 0 } },
  { name: "gooey-light-on-dark", id: "gooey", values: { detail: 30, ink: "#f4ecd8", paper: "#20232b", goo: 0.2, rough: 1 } },
  { name: "letterpress", id: "letterpress", values: { detail: 50 } },
  { name: "letterpress-blind", id: "letterpress", values: { detail: 50, mode: "blind", levels: 2, depth: 1, angle: 45 } },
  { name: "letterpress-ink-inverted", id: "letterpress", values: { detail: 40, mode: "ink", ink: "#b0302a", levels: 1, soft: 0 }, tone: { invert: true } },
  { name: "letterpress-holo", id: "letterpress", values: { detail: 60, mode: "holo", soft: 1, angle: 200 } },
  { name: "screenprint", id: "screenprint", values: { detail: 60 } },
  { name: "screenprint-two-inks-shift", id: "screenprint", values: { detail: 50, levels: 2, shift: 1 } },
  { name: "screenprint-palette", id: "screenprint", values: { detail: 60 }, palette: "#e63946,#1d3557,#f1c453" },
  { name: "screenprint-inverted", id: "screenprint", values: { detail: 60, levels: 5 }, tone: { invert: true } },
  { name: "comic", id: "comic", values: { detail: 30 } },
  { name: "comic-image-four-inks", id: "comic", values: { detail: 30, colour: "image", inks: 4 } },
  { name: "comic-no-line-shift", id: "comic", values: { detail: 24, outline: 0, shift: 1, dots: 1 } },
  { name: "comic-faint-line-inverted", id: "comic", values: { detail: 30, outline: 0.05, ink: "#3a1d5c", paper: "#fff8dc" }, tone: { invert: true } },
  { name: "linocut", id: "linocut", values: { detail: 24 } },
  { name: "linocut-flat", id: "linocut", values: { detail: 40, carve: "flat" } },
  { name: "linocut-fine-inverted", id: "linocut", values: { detail: 64 }, tone: { invert: true } },
  { name: "linocut-light-ink", id: "linocut", values: { detail: 30, ink: "#f2ece1", paper: "#161413" } },
  { name: "linocut-busy-fine", id: "linocut", values: { detail: 110 } }, // the flow lines on a grid coarser than the carving's
  { name: "linocut-coarse-large", id: "linocut", values: { detail: 20 }, scale: 2 }, // crumbs on a raster smaller than the render
  { name: "typewriter", id: "typewriter", values: { detail: 40 }, scale: 3 },
  { name: "typewriter-two-fewer-marks", id: "typewriter", values: { detail: 50, ribbon: "two", tones: 5, field: 0.6 }, scale: 3 },
  { name: "typewriter-red-even-inverted", id: "typewriter", values: { detail: 40, ribbon: "red", strike: 0 }, tone: { invert: true }, scale: 3 },
  { name: "receipt", id: "receipt", values: { detail: 160 }, scale: 3 },
  { name: "receipt-matrix", id: "receipt", values: { kind: "matrix", detail: 300 }, scale: 3 },
  { name: "receipt-bare-narrow-faded", id: "receipt", values: { detail: 120, text: "none", strip: 0.4, fade: 1, band: 1, ink: "#3b1f6e", paper: "#2a2a2e" }, scale: 3 },
  { name: "stamp", id: "stamp", scale: 2 },
  { name: "stamp-name-tilted-full-mark", id: "stamp", values: { value: "name", tilt: 8, margin: 1, perf: 1, post: 1, ink: "#141414" }, scale: 2 },
  { name: "stamp-bare-unmarked-inverted", id: "stamp", values: { value: "none", tilt: 0, margin: 0, perf: 0, post: 0, paper: "#2a2a2e" }, tone: { invert: true }, scale: 2 },
  { name: "barrier", id: "barrier", values: { lines: 20 }, scale: 2 },
  { name: "barrier-turn-wood-tilted", id: "barrier", values: { lines: 16, frames: 3, motion: "turn", step: 1, tilt: 3, edge: "wood" }, scale: 2 },
  { name: "barrier-point-shift-bare-inverted", id: "barrier", values: { lines: 24, frames: 6, motion: "shift", aim: "point", cover: 0.3, edge: "none", ink: "#f0e6d0", ink2: "#3a0d16", paper: "#1c1a22" }, tone: { invert: true }, scale: 2 },
  { name: "barrier-rise-all-covered", id: "barrier", values: { lines: 30, frames: 2, motion: "rise", aim: "point", cover: 1 }, scale: 2 },
];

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

/** The harness in a context of its own, on a device without the WebGL extensions `hidden` (a pattern) names (as glass-lens.test.ts). */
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

describe("the Print effects", () => {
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
    ["mezzotint", { detail: 160 }, 2],
    ["riso", { detail: 40 }, 2],
    ["newsprint", { detail: 40 }, 2],
    ["duotone", { edge: "brushed" }, 2],
    ["banknote", { detail: 60 }, 2],
    ["banknote", { detail: 120 }, 8], // big enough that a draft lays its grid out at its own pixels (engravingGrid)
    ["gooey", { detail: 30 }, 2],
    ["letterpress", { detail: 50 }, 2],
    ["screenprint", { detail: 60, shift: 1 }, 2],
    ["comic", { detail: 30 }, 2],
    ["linocut", { detail: 24 }, 2],
    ["typewriter", { detail: 40 }, 3],
    ["receipt", { detail: 160 }, 3],
    ["receipt", { kind: "matrix", detail: 300 }, 3],
    ["stamp", {}, 2],
    ["stamp", { value: "name", tilt: 8, post: 1 }, 2],
    ["barrier", { lines: 20 }, 2],
    ["barrier", { lines: 16, motion: "turn", edge: "wood", tilt: 3 }, 2],
    ["barrier", { lines: 48 }, 8], // big enough that a draft lays its grid out at its own pixels (gridOf)
    ["barrier", { lines: 40, motion: "turn", edge: "wood" }, 8],
  ] as const)("%s's draft is its full render made smaller (%j, the card times %i)", async (id, values, scale) => {
    const full = await draw({ name: id, id, values }, false, scale), draft = await draw({ name: id, id, values }, true, scale);
    expect(draftMatch(draft, full)).toBeGreaterThan(0.99);
  });

  // A device that can't draw into floats, or only into 16-bit ones, takes its own path (Inspora Tools spec,
  // Robustness), and each effect draws much the same there. Letterpress draws its plate's heights into a float target,
  // Comic its plates and Screen print its stencils (bytes where there are no float targets, blurred masks whose cut
  // lands within a hair); Comic's line is drawn on the CPU there.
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
      ...[...new Map(CASES.map((c) => [c.id, c])).values()].map((c) => [c.id, c.values ?? {}, c.scale ?? 1] as const),
      ["letterpress", { detail: 50, mode: "blind", levels: 2, depth: 1, angle: 45 }, 1],
      ["letterpress", { detail: 60, mode: "holo", soft: 1, angle: 200 }, 1],
    ] as const)("%s (%j) draws much the same", async (id, values, scale) => {
      const floats = await draw({ name: id, id, values }, false, scale), there = await draw({ name: id, id, values }, false, scale, page);
      expect(difference(there, floats).mean).toBeLessThan(1);
    });
  });
});
