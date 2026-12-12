import { fileURLToPath } from "node:url";
import type { BrowserContext, Page } from "playwright-core";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { bytesOf, type Harness, openHarness } from "../engine/testing/browser";
import { difference, draftMatch, type Rgba, stored } from "../engine/testing/compare";

// The Drawn effects of ticket 09, each drawn on the test card at fixed settings and compared with its stored result
// (results/<case>.png; UPDATE_RESULTS=1 writes them again). Runs on SwiftShader in headless Chromium. Paint, ported in
// ticket 04, is in effects.test.ts.

const W = 160, H = 100;
// scale: the card drawn this many times larger, for marks too fine to read on the card itself
type Case = { name: string; id: string; values?: Record<string, number | string>; tone?: Record<string, number | boolean>; palette?: string; scale?: number };
const CASES: Case[] = [
  { name: "contour", id: "contour", scale: 2 },
  { name: "contour-many-heavy", id: "contour", values: { levels: 40, size: 2.5, detail: 220 }, scale: 2 },
  { name: "contour-original-dark-inverted", id: "contour", values: { colour: "image", paper: "#15171c", levels: 10 }, tone: { invert: true }, scale: 2 },
  { name: "crosshatch", id: "crosshatch", scale: 2 },
  { name: "crosshatch-hand-two-layers", id: "crosshatch", values: { pen: "hand", levels: 2, angle: 30, size: 1.2 }, scale: 2 },
  { name: "crosshatch-coarse-inverted", id: "crosshatch", values: { detail: 40, levels: 3 }, tone: { invert: true }, scale: 2 },
  { name: "oneline", id: "oneline", scale: 2 },
  { name: "oneline-rings-off-centre", id: "oneline", values: { kind: "rings", detail: 40, cx: 0.7, cy: 0.3 }, scale: 2 },
  { name: "oneline-squiggle-inverted", id: "oneline", values: { kind: "squiggle", detail: 60, wave: 1, size: 0.6 }, tone: { invert: true }, scale: 2 },
  { name: "pointillism", id: "pointillism", scale: 2 },
  { name: "pointillism-few-mixed-large", id: "pointillism", values: { detail: 50, colours: 5, mix: 1, size: 1.6, seed: 31 }, scale: 2 },
  { name: "pointillism-light-paper", id: "pointillism", values: { detail: 120, mix: 0, paper: "#f2eee4" }, scale: 2 },
  { name: "ridges", id: "ridges", scale: 2 },
  { name: "ridges-tall-pulsing-fine", id: "ridges", values: { detail: 120, height: 1, pulse: 1, size: 0.6 }, scale: 2 },
  { name: "ridges-flat-heavy-light", id: "ridges", values: { detail: 30, height: 0.2, size: 3, ink: "#1d1d1f", paper: "#efece4" }, tone: { contrast: 1.4 }, scale: 2 },
  { name: "sketch", id: "sketch", scale: 2 },
  { name: "sketch-charcoal-long-heavy", id: "sketch", values: { medium: "charcoal", length: 1, pressure: 1, outline: 0.3, seed: 40 }, scale: 2 },
  { name: "sketch-no-outline-light", id: "sketch", values: { pressure: 0.2, length: 0, outline: 0 }, scale: 2 },
  { name: "stipple", id: "stipple", scale: 2 },
  { name: "stipple-fine-small", id: "stipple", values: { detail: 260, size: 0.5 }, scale: 2 },
  { name: "stipple-highlights", id: "stipple", values: { detail: 120, ink2: "#c9a227", paper: "#3b3f46" }, scale: 2 },
  { name: "stipple-original-dark-inverted", id: "stipple", values: { detail: 140, colour: "image", paper: "#121418" }, tone: { invert: true }, scale: 2 },
  { name: "filings", id: "filings", scale: 2 },
  { name: "filings-dense-long-bristling", id: "filings", values: { amount: 1, length: 1.6, bristles: 1, haze: 1, seed: 19 }, scale: 2 },
  { name: "filings-sparse-no-haze-inverted", id: "filings", values: { amount: 0.1, bristles: 0, haze: 0, ink: "#e7e2d6", paper: "#22201d" }, tone: { invert: true }, scale: 2 },
  { name: "lineart", id: "lineart", scale: 2 },
  { name: "lineart-blueprint-heavy", id: "lineart", values: { mode: "blueprint", weight: 1, wash: 0, ink: "#e8f0ff", paper: "#1f4e8c" }, scale: 2 },
  { name: "lineart-neon-fine", id: "lineart", values: { mode: "neon", detail: 0.9, thresh: 0.7, ink: "#5cf2ff", paper: "#07070c" }, scale: 2 },
  { name: "lineart-night", id: "lineart", values: { mode: "night", ink: "#f4f0e6", paper: "#10131c" }, scale: 2 },
  { name: "lineart-outline", id: "lineart", values: { mode: "outline", ink: "#ffb547", paper: "#0e1626" }, scale: 2 },
  { name: "lineart-outline-light-washed", id: "lineart", values: { mode: "outline", wash: 0.6, weight: 0.8, ink: "#20304f", paper: "#f3efe4" }, scale: 2 },
  { name: "lines", id: "lines", scale: 2 },
  { name: "lines-wave-tilted", id: "lines", values: { style: "wave", angle: 30, detail: 60 }, scale: 2 },
  { name: "lines-hatch", id: "lines", values: { style: "hatch", detail: 80 }, scale: 2 },
  { name: "lines-angles", id: "lines", values: { style: "angles", detail: 90 }, scale: 2 },
  { name: "lines-angles-turned-heavy-inverted", id: "lines", values: { style: "angles", detail: 120, turn: 1.5, weight: 2, angle: 60 }, tone: { invert: true }, scale: 2 },
  // the thread is laid out at its true width, a tenth of a pixel on the card times 2: drawn larger to be seen
  { name: "stringart", id: "stringart", scale: 4 },
  { name: "stringart-square-dark-board", id: "stringart", values: { shape: "square", ink: "#f2ede4", paper: "#16171c" }, scale: 4 },
  { name: "stringart-few-thick-plain-inverted", id: "stringart", values: { pins: 150, lines: 1500, weight: 2.5, crisp: 0 }, tone: { invert: true }, scale: 4 },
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

describe("the Drawn effects", () => {
  it.each(CASES)("$name draws as stored", async (c) => {
    const actual = await draw(c, false, c.scale);
    const diff = difference(actual, await stored(result(c.name), actual));
    expect(diff.mean, c.name).toBeLessThan(1);
    expect(diff.off, c.name).toBeLessThan(0.005);
    expect(harness.errors).toEqual([]);
  }, 20_000); // a fine Stipple or String art lays out for a second or more, longer when other suites share the GPU

  it.each(CASES)("$name gives back every surface it draws with, full and draft", async (c) => {
    for (const draft of [false, true]) {
      const left = await harness.page.evaluate((args) => window.H.leftBehind(args), { id: c.id, values: c.values, tone: c.tone, palette: c.palette, width: W, height: H, draft, post: true });
      expect(left, draft ? "draft" : "full").toBe(0);
    }
  }, 20_000); // four full layouts, none kept (each render uploads its picture anew): a fine Stipple takes most of 5 s

  // A draft is the full render made smaller (effects.test.ts says why): each of its pixels lies between the darkest
  // and lightest of the four it stands for.
  it.each([
    ["contour", {}, 8],
    ["contour", { colour: "image" }, 8],
    ["crosshatch", {}, 8],
    ["crosshatch", { pen: "hand" }, 4],
    ["oneline", {}, 4],
    ["oneline", { kind: "squiggle" }, 4],
    ["pointillism", {}, 4],
    ["pointillism", { paper: "#f2eee4" }, 4],
    ["ridges", {}, 4],
    ["ridges", { detail: 120, height: 1, pulse: 1 }, 4],
    ["sketch", {}, 4],
    ["sketch", { medium: "charcoal" }, 4],
    ["stipple", {}, 4],
    ["stipple", { ink2: "#c9a227" }, 4],
    ["filings", {}, 4],
    ["filings", { bristles: 1, haze: 1 }, 4],
    ["lineart", {}, 4],
    ["lineart", { mode: "blueprint" }, 4],
    ["lineart", { mode: "outline", ink: "#ffb547", paper: "#0e1626" }, 4],
    ["lines", {}, 2],
    ["lines", { style: "wave", angle: 30 }, 4], // on the card times 2 its slanted lines are under two draft pixels apart, too fine to stay between their four
    ["lines", { style: "angles", detail: 90 }, 4],
    ["stringart", {}, 4],
    ["stringart", { shape: "square", weight: 2, crisp: 0 }, 4],
  ] as const)("%s's draft is its full render made smaller (%j, the card times %i)", async (id, values, scale) => {
    const full = await draw({ name: id, id, values }, false, scale), draft = await draw({ name: id, id, values }, true, scale);
    expect(draftMatch(draft, full)).toBeGreaterThan(0.99);
  });

  // The layouts that take long on the CPU report their progress through input.checkpoint, which lets a newer request
  // or a Cancel in between steps (Image Effects spec, Performance: slower ones show progress and can be cancelled).
  it.each(["crosshatch", "filings", "lineart", "sketch", "stipple", "stringart"])("%s reports its progress as it lays out", async (id) => {
    const seen = await harness.page.evaluate((c) => window.H.checkpoints(c), { id, width: W * 2, height: H * 2 });
    expect(seen.length).toBeGreaterThanOrEqual(2);
    expect(seen.every((p, i) => p >= 0 && p < 1 && (i === 0 || p >= seen[i - 1]))).toBe(true);
  }, 20_000);

  // A drag of a setting the layout doesn't hang on only redraws: the second render reports no progress.
  it.each([
    ["crosshatch", { size: 1.4 }],
    ["crosshatch", { size: 0.3 }],
    ["filings", { haze: 0.9 }],
    ["filings", { haze: 0 }],
    ["lineart", { weight: 0.9, wash: 0.8 }],
    ["stringart", { weight: 2, crisp: 0.2 }],
  ] as const)("%s keeps its layout when %j changes", async (id, then) => {
    expect(await harness.page.evaluate((c) => window.H.checkpoints(c), { id, width: W * 2, height: H * 2, then })).toEqual([]);
  }, 20_000);

  // A device that can't draw into floats, or only into 16-bit ones, takes its own path (Inspora Tools spec,
  // Robustness), and each effect draws much the same there. Stipple relaxes its dots on the CPU there, finding each
  // cell's nearest dot exactly where the GPU floods: the same tones, a few dots settled a little elsewhere.
  const SETTLES_ELSEWHERE = new Set(["stipple"]);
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

    const drawable = [...new Map(CASES.map((c) => [`${c.id} ${JSON.stringify(c.values ?? {})}`, c])).values()];
    it.each(drawable.map((c) => [c.id, c.values ?? {}, c.scale ?? 1] as const))("%s (%j) draws much the same", async (id, values, scale) => {
      const floats = await draw({ name: id, id, values }, false, scale), there = await draw({ name: id, id, values }, false, scale, page);
      expect(difference(there, floats).mean).toBeLessThan(SETTLES_ELSEWHERE.has(id) ? 1.5 : 1);
    }, 20_000); // String art lays its thread out again on the other page: a second or two on the CPU
  });
});

// Lines' Angles came from an X post after one plotter drawing (Image Effects spec, "Effects and kinds that came from X
// posts"): it ships with the method only, without the sheet's diagonal sweep or a preset after it.
describe("Lines' Angles", () => {
  it("has no sweep setting and no preset after the drawing", async () => {
    const { effectById } = await import("../table");
    const { HOUSE_PRESETS, PRESET_NAMES, WORK_PRESETS } = await import("../presets");
    const lines = effectById("lines")!;
    expect(lines.settings.map((s) => s.key)).not.toContain("sweep");
    expect(lines.settings.map((s) => s.label.toLowerCase()).join(" ")).not.toMatch(/sweep|komura/);
    const angles = lines.settings.find((s) => s.key === "style");
    expect(angles?.type === "choice" && angles.brings?.angles).toBeFalsy(); // opening Angles brings no sheet's settings
    expect(WORK_PRESETS.filter((p) => p.effect === "lines" && p.values?.style === "angles")).toEqual([]);
    expect(JSON.stringify([HOUSE_PRESETS, PRESET_NAMES, WORK_PRESETS])).not.toMatch(/komura/i);
  });
});

// Line art's Outline came from an X post that opened it on violet #494aff on black: ours opens on colours of our own.
describe("Line art's Outline", () => {
  it("opens on our own colours, not the post's violet on black, and gives the kind's colours back for another kind", async () => {
    const { newLayer, setValue } = await import("../design");
    const outline = setValue(newLayer("lineart"), "mode", "outline");
    expect([outline.values.ink, outline.values.paper]).toEqual(["#ffb547", "#0e1626"]);
    expect(JSON.stringify(outline.values).toLowerCase()).not.toMatch(/#494aff/);
    const ink = setValue(outline, "mode", "ink");
    expect([ink.values.ink, ink.values.paper]).toEqual([newLayer("lineart").values.ink, newLayer("lineart").values.paper]);
  });
});
