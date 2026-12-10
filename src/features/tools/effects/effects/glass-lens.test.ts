import { fileURLToPath } from "node:url";
import type { BrowserContext, Page } from "playwright-core";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { allSettings } from "../design";
import { bytesOf, type Harness, openHarness } from "../engine/testing/browser";
import { difference, draftMatch, type Rgba, stored } from "../engine/testing/compare";
import { EFFECTS } from "../table";

// The Glass and lens effects of ticket 10, each drawn on the test card at fixed settings and compared with its stored
// result (results/<case>.png; UPDATE_RESULTS=1 writes them again). Runs on SwiftShader in headless Chromium. Glass's
// first kinds and Focus are in effects.test.ts with ticket 04's.

const W = 160, H = 100;
type Case = { name: string; id: string; values?: Record<string, number | string>; tone?: Record<string, number | boolean> };
/** Glass's Blinds with the settings the kind brings, as its row in the effects table gives them. */
const glassKind = EFFECTS.find((e) => e.id === "reeded")!.settings.find((s) => s.key === "glass");
const BLINDS = { glass: "blinds", ...(glassKind?.type === "choice" ? glassKind.brings?.blinds : {}) };
const CASES: Case[] = [
  { name: "motion", id: "motion" },
  { name: "motion-line-long", id: "motion", values: { amount: 1, angle: 30, split: 0 } },
  { name: "motion-zoom-keep", id: "motion", values: { mode: "zoom", amount: 0.6, keep: 0.4, cx: 0.3, cy: 0.6 } },
  { name: "motion-spin-split", id: "motion", values: { mode: "spin", amount: 0.7, split: 0.6 }, tone: { contrast: 1.2, invert: true } },
  { name: "kaleido", id: "kaleido" },
  { name: "kaleido-point-turned", id: "kaleido", values: { aim: "point", cx: 0.3, cy: 0.6, segments: 5, turn: 40, zoom: 1.6 } },
  { name: "kaleido-mirror", id: "kaleido", values: { mode: "mirror" } },
  { name: "kaleido-droste", id: "kaleido", values: { mode: "droste", turn: 30, zoom: 0.7 }, tone: { light: 0.1 } },
  { name: "distort", id: "distort" },
  { name: "distort-bulge-split", id: "distort", values: { mode: "bulge", amount: 0.6, split: 0.5, hue: 0.3 } },
  { name: "distort-pinch", id: "distort", values: { mode: "pinch", amount: 0.7, cx: 0.3, cy: 0.6 } },
  { name: "distort-ripple", id: "distort", values: { mode: "ripple", amount: 0.9, radius: 0.4 } },
  { name: "distort-polar", id: "distort", values: { mode: "polar", amount: 0.3 } },
  { name: "distort-fisheye", id: "distort", values: { mode: "fisheye", amount: 1, radius: 0.9, split: 0.3, hue: 0.7 } },
  { name: "water", id: "water" },
  { name: "water-deep-coarse", id: "water", values: { scale: 0.1, depth: 0.8, bend: 1, amount: 0.8, seed: 31 } },
  { name: "water-light", id: "water", values: { kind: "light", scale: 0.9 }, tone: { contrast: 0.8 } },
  { name: "dome", id: "dome" },
  { name: "dome-copy-tilt", id: "dome", values: { cells: 6, copy: 0.6, tilt: 0.9, gap: 0.6, shine: 1, disperse: 1, paper: "#f1efe7" } },
  { name: "prism", id: "prism" },
  { name: "prism-few-moved", id: "prism", values: { count: 7, spread: 1, focus: 0.1, cx: 0.2, cy: 0.8, seed: 40 }, tone: { contrast: 1.3 } },
  { name: "prism-no-streak", id: "prism", values: { count: 64, smear: 0, disperse: 1, focus: 0.9 }, tone: { invert: true } },
  { name: "shatter", id: "shatter" },
  { name: "shatter-point-many", id: "shatter", values: { aim: "point", cx: 0.5, cy: 0.5, shards: 48, rings: 10, spread: 1, tilt: 1, crack: 1, seed: 23 } },
  { name: "shatter-few-plain", id: "shatter", values: { shards: 6, rings: 1, crack: 0 }, tone: { invert: true } },
  { name: "lens", id: "lens" },
  { name: "lens-pill-frost-dim", id: "lens", values: { shape: "pill", aim: "point", cx: 0.6, cy: 0.4, frost: 0.5, back: "dim", disperse: 1 } },
  { name: "lens-ring-blur", id: "lens", values: { shape: "ring", size: 0.8, back: "blur", rim: 1, refract: 1 } },
  { name: "lens-bubbles", id: "lens", values: { shape: "bubbles", seed: 12, size: 0.6 }, tone: { contrast: 1.2 } },
  { name: "fogpane", id: "fogpane" },
  { name: "fogpane-stroke-placed", id: "fogpane", values: { wipe: "stroke", aim: "point", cx: 0.3, cy: 0.6, size: 0.5, fog: 1, drops: 1, drips: 1, seed: 40 } },
  { name: "fogpane-no-wipe", id: "fogpane", values: { wipe: "none", fog: 0.2, drops: 0.2, drips: 0 }, tone: { invert: true } },
  { name: "blinds", id: "reeded", values: BLINDS },
  { name: "blinds-deep-split", id: "reeded", values: { glass: "blinds", ribs: 18, angle: 120, depth: 0.9, frost: 0.6, split: 1, highlight: 1 }, tone: { contrast: 1.3 } },
  { name: "blinds-shallow", id: "reeded", values: { glass: "blinds", ribs: 90, depth: 0.05, split: 0 }, tone: { invert: true } },
  { name: "stained", id: "stained" },
  { name: "stained-coarse-dark", id: "stained", values: { cells: 12, lead: 1, bars: 1, light: 0, seed: 40 }, tone: { contrast: 1.3 } },
  { name: "stained-fine-no-bars", id: "stained", values: { cells: 70, lead: 0, bars: 0, light: 1 }, tone: { invert: true } },
  { name: "stained-six-colours", id: "stained", values: { colours: 6, cells: 30 } },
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

describe("the Glass and lens effects", () => {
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

  // Compound eye opens with Copy at 0: each lens shows only what lies under it, so the card's red disc (at 0.3, 0.6 of
  // the frame, 0.14 of its height across) is seen only round where it is; with Copy up, far lenses show it too.
  it("Compound eye opens with no repeats of the picture", async () => {
    const farthestRed = async (values: Record<string, number>) => {
      const p = await draw({ name: "dome", id: "dome", values }, false, 2);
      let far = 0;
      for (let y = 0; y < p.height; y++) {
        for (let x = 0; x < p.width; x++) {
          const o = (y * p.width + x) * 4;
          if (p.data[o] > 150 && p.data[o + 1] < 90 && p.data[o + 2] < 90) far = Math.max(far, Math.hypot(x - 0.3 * p.width, y - 0.6 * p.height) / p.height);
        }
      }
      return far;
    };
    expect(await farthestRed({})).toBeLessThan(0.3);
    expect(await farthestRed({ copy: 0.8 })).toBeGreaterThan(0.45);
  });

  // Foggy window's Place decides where the wipe goes: Auto puts it on the subject wherever Across and Down sit (his put
  // it there only while both sat at their defaults, so dragging one through its default snapped the wipe to the subject)
  it("Foggy window places its wipe by Place, not by where Across and Down sit", async () => {
    const auto = await draw({ name: "fogpane", id: "fogpane" }), moved = await draw({ name: "fogpane", id: "fogpane", values: { cx: 0.2, cy: 0.8 } });
    expect(difference(moved, auto).mean).toBe(0);
    const point = await draw({ name: "fogpane", id: "fogpane", values: { aim: "point" } }), pointMoved = await draw({ name: "fogpane", id: "fogpane", values: { aim: "point", cx: 0.2, cy: 0.8 } });
    expect(difference(point, auto).mean).toBeGreaterThan(1);
    expect(difference(pointMoved, point).mean).toBeGreaterThan(1);
  });

  // Foggy window keeps where Auto puts the wipe in fractions of the frame, so a render of the same shape at another
  // size (an export after the stage) puts it in the same place; kept in pixels, the second size's wipe sat at the first's
  it("Foggy window places its wipe alike at two sizes of the same shape", async () => {
    await draw({ name: "fogpane", id: "fogpane", tone: { light: 0.013 } }); // a tone no other case draws: its estimate made at the card's size
    const after = await draw({ name: "fogpane", id: "fogpane", tone: { light: 0.013 } }, false, 2);
    const fresh = await draw({ name: "fogpane", id: "fogpane", tone: { light: 0.014 } }, false, 2); // its estimate made at this size
    expect(difference(after, fresh).mean).toBeLessThan(1);
  });

  // Under Place › Auto, Wipe size scales the subject's own size and every step of the slider moves the wipe, its ends
  // too (scaled and then clamped to the slider's range, the top of it did nothing on a large subject)
  it("Foggy window's Wipe size moves the wipe at both ends of the slider under Auto", async () => {
    const at = (size: number) => draw({ name: "fogpane", id: "fogpane", values: { size } });
    expect(difference(await at(0.6), await at(0.56)).mean).toBeGreaterThan(0.1);
    expect(difference(await at(0.1), await at(0.14)).mean).toBeGreaterThan(0.1);
  });

  // A device that draws into 16-bit floats, or can't draw into floats at all, takes the 16-bit or the 8-bit path
  // (Inspora Tools spec, Robustness), and each effect draws much the same there: Stained glass keeps its glass in
  // bytes (0.7 off), Water takes its ripples' slopes before they are kept in bytes (4.3 off when it took them from
  // domes kept in bytes) and reads 16-bit floats back as 32-bit ones, and Prism's texture, kept in bytes, moves the
  // picture by a hundredth of a level even at full Spread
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
      ["stained", {}],
      ["stained", { colours: 6 }],
      ["reeded", {}],
      ["reeded", { glass: "blinds" }],
      ["fogpane", {}],
      ["lens", { back: "blur", frost: 0.5 }],
      ["dome", {}],
      ["prism", {}],
      ["prism", { count: 7, spread: 1, focus: 0, disperse: 1 }],
      ["shatter", {}],
      ["water", {}],
      ["water", { scale: 0.1, depth: 0.8, bend: 1, amount: 0.8, seed: 31 }],
      ["distort", {}],
      ["kaleido", {}],
      ["focus", {}],
      ["motion", {}],
    ] as const)("%s (%j) draws much the same", async (id, values) => {
      const floats = await draw({ name: id, id, values }, false, 2), there = await draw({ name: id, id, values }, false, 2, page);
      expect(difference(there, floats).mean).toBeLessThan(1);
    });
  });

  // Stained glass has only the Full window: no window choice in its settings, and an Arch asked for draws the full window
  it("Stained glass has no Arch window", async () => {
    const settings = allSettings(EFFECTS.find((e) => e.id === "stained")!);
    expect(settings.map((s) => s.key)).not.toContain("frame");
    expect(settings.flatMap((s) => (s.type === "choice" ? s.options.map((o) => o.value) : []))).not.toContain("arch");
    const full = await draw({ name: "stained", id: "stained" }), arch = await draw({ name: "stained", id: "stained", values: { frame: "arch" } });
    expect(difference(arch, full).mean).toBe(0);
  });

  // a draft is the full render made smaller (see effects.test.ts)
  it.each([
    ["motion", {}, 2],
    ["motion", { mode: "spin", amount: 0.7, split: 0.6 }, 2],
    ["kaleido", {}, 2],
    ["distort", { mode: "fisheye", amount: 1, split: 0.3 }, 2],
    ["water", {}, 2],
    ["dome", {}, 2],
    ["prism", {}, 2],
    ["shatter", {}, 4],
    ["lens", { back: "blur", frost: 0.4 }, 4],
    ["fogpane", {}, 4],
    ["reeded", BLINDS, 4],
    ["stained", {}, 4],
    ["stained", { colours: 6 }, 4],
  ] as const)("%s's draft is its full render made smaller (%j, the card times %i)", async (id, values, scale) => {
    const full = await draw({ name: id, id, values }, false, scale), draft = await draw({ name: id, id, values }, true, scale);
    expect(draftMatch(draft, full)).toBeGreaterThan(0.99);
  });
});
