import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { bytesOf, type Harness, openHarness } from "../engine/testing/browser";
import { registeredIds } from "../engine/registry";
import { difference, draftMatch, type Rgba, stored } from "../engine/testing/compare";

// The five effects of ticket 04, each drawn on the test card at fixed settings and compared with its stored result
// (results/<case>.png; UPDATE_RESULTS=1 writes them again). Runs on SwiftShader in headless Chromium.

const W = 160, H = 100;
type Case = { name: string; id: string; values?: Record<string, number | string>; tone?: Record<string, number | boolean> };
const GLASSES = ["brick", "rain", "ripple", "flemish", "hammered", "frosted"];
const CASES: Case[] = [
  { name: "halftone", id: "halftone" },
  { name: "halftone-coarse", id: "halftone", values: { detail: 30 } },
  { name: "halftone-square-original", id: "halftone", values: { shape: "square", colour: "image", angle: 15, detail: 40 } },
  { name: "halftone-light-on-dark", id: "halftone", values: { ink: "#f5efe0", paper: "#1b2a4a", detail: 50 } },
  { name: "dither", id: "dither" },
  { name: "dither-bayer-coarse", id: "dither", values: { detail: 40 } },
  { name: "dither-floyd-tones-round", id: "dither", values: { method: "floyd", levels: 3, gap: 0.3, shape: "round", detail: 60 } },
  { name: "dither-gameboy-atkinson", id: "dither", values: { retro: "gameboy", method: "atkinson", detail: 80 } },
  { name: "dither-pico8-noise", id: "dither", values: { retro: "pico8", method: "noise", detail: 80 } },
  { name: "dither-c64-burkes-inverted", id: "dither", values: { retro: "c64", method: "burkes", detail: 80, gap: 0.2 }, tone: { invert: true } },
  { name: "paint-oil", id: "paint" },
  { name: "paint-gouache", id: "paint", values: { medium: "gouache", brush: 0.2 } },
  { name: "paint-water", id: "paint", values: { medium: "water", wet: 0.9 } },
  { name: "glass-reeded", id: "reeded" },
  { name: "glass-fluted-angle", id: "reeded", values: { profile: "fluted", angle: 30, ribs: 16, split: 0.6 } },
  { name: "glass-prism-frost", id: "reeded", values: { profile: "prism", frost: 0.6, ribs: 12 } },
  ...GLASSES.map((glass) => ({ name: `glass-${glass}`, id: "reeded", values: { glass, ribs: 12, depth: 0.6 } })),
  { name: "focus", id: "focus" },
  { name: "focus-band-mini", id: "focus", values: { shape: "band", at: 0.5, mini: 0.8 } },
  { name: "focus-radial", id: "focus", values: { shape: "radial", amount: 1 }, tone: { contrast: 1.3, light: 0.1 } },
];

const result = (name: string) => fileURLToPath(new URL(`./results/${name}.png`, import.meta.url));
let harness: Harness;

async function draw(c: Case, draft = false, scale = 1): Promise<Rgba> {
  const width = W * scale, height = H * scale;
  const b64 = await harness.page.evaluate((args) => window.H.effect(args), { id: c.id, values: c.values, tone: c.tone, width, height, draft });
  return { width: draft ? width / 2 : width, height: draft ? height / 2 : height, data: bytesOf(b64) };
}

beforeAll(async () => {
  harness = await openHarness();
}, 120_000);
afterAll(() => harness?.close());

describe("the first five effects", () => {
  it.each(CASES)("$name draws as stored", async (c) => {
    const actual = await draw(c);
    const diff = difference(actual, await stored(result(c.name), actual));
    expect(diff.mean, c.name).toBeLessThan(1);
    expect(diff.off, c.name).toBeLessThan(0.005);
    expect(harness.errors).toEqual([]);
  });

  it.each([...registeredIds()])("%s draws the same picture every time", async (id) => {
    const a = await draw({ name: id, id }), b = await draw({ name: id, id });
    expect(difference(a, b).mean).toBe(0);
  });

  it.each(CASES)("$name gives back every surface it draws with, full and draft", async (c) => {
    for (const draft of [false, true]) {
      const left = await harness.page.evaluate((args) => window.H.leftBehind(args), { id: c.id, values: c.values, tone: c.tone, width: W, height: H, draft, post: true });
      expect(left, draft ? "draft" : "full").toBe(0);
    }
  });

  // A draft is the full render made smaller: its grid, strokes and blurs are laid out at the full size, so each of
  // its pixels lies between the darkest and lightest of the four it stands for. Paint and Focus lay out by pixels, so
  // a draft laid out at its own size fails this (98% of Paint's pixels at 640 × 400, 79% of Focus's); the others lay
  // out by proportion. Paint's draft lays its grid out no finer than its own pixels, which still passes at 1280 × 800:
  // at the default Brush and at Brush 0, where its grid is coarsest against the full render's (half as fine). On a
  // small picture at Brush 0 its blur is a single cell, which a coarser grid can't follow, so the grid stays.
  it.each([
    ["halftone", { detail: 40 }, 2],
    ["dither", { detail: 40 }, 2],
    ["paint", {}, 8],
    ["paint", { brush: 0 }, 8],
    ["paint", { brush: 0 }, 4],
    ["reeded", { ribs: 16 }, 2],
    ["focus", {}, 2],
  ] as const)("%s's draft is its full render made smaller (%j, the card times %i)", async (id, values, scale) => {
    const full = await draw({ name: id, id, values }, false, scale), draft = await draw({ name: id, id, values }, true, scale);
    expect(draftMatch(draft, full)).toBeGreaterThan(0.99);
  });
});

// Dots drawn as his canvas fills shapes: a flat tone gets its share of ink at any dot size, and dots that meet close
// up. An edge a pixel soft round each dot, sampled once a pixel, inked dots a pixel or two wide up to half as much
// again, and left a speck of paper where dots met (the parity check against his build found both).
describe("dots", () => {
  /** How far each pixel lies from the paper toward the ink, 0..1 (red channel). */
  const inkOf = (p: Rgba, ink: number, paper: number) => Float32Array.from({ length: p.width * p.height }, (_, i) => (paper - p.data[i * 4]) / (paper - ink));
  const mean = (a: Float32Array) => a.reduce((s, v) => s + v, 0) / a.length;
  async function onGrey(id: string, grey: number, width: number, height: number, values: Record<string, number | string>): Promise<Rgba> {
    const b64 = await harness.page.evaluate((args) => window.H.effect(args), { id, values, tone: { contrast: 1, light: 0 }, width, height, grey });
    return { width, height, data: bytesOf(b64) };
  }

  // a flat grey g above 80% light needs 1 - (g/255 - 0.8) / 0.2 of ink (the light field stretches a flat picture no
  // further than a fifth of the range); Halftone's ink #1e1e1d on #efebe2
  it.each([
    [230, 0.49, 192, 128, 96], // cells 1.3 pixels across
    [230, 0.49, 192, 128, 32], // 4
    [230, 0.49, 384, 256, 20], // 12.8
    [217, 0.745, 192, 128, 96],
    [217, 0.745, 384, 256, 20],
  ])("Halftone inks a flat grey %i at its share of ink (%f) at %i x %i, Detail %i", async (grey, share, width, height, detail) => {
    for (const shape of ["round", "square"]) {
      const ink = mean(inkOf(await onGrey("halftone", grey, width, height, { detail, shape }), 30, 239));
      expect(Math.abs(ink - share), `${shape}: ${ink.toFixed(3)}`).toBeLessThan(0.02);
    }
  });

  it.each(["round", "square"])("Halftone's %s dots close up on full ink, leaving no paper where they meet", async (shape) => {
    const ink = inkOf(await onGrey("halftone", 0, 384, 256, { detail: 40, shape }), 30, 239);
    let lightest = 1, light = 0;
    for (const v of ink) {
      lightest = Math.min(lightest, v);
      if (v < 0.9) light++;
    }
    expect(lightest).toBeGreaterThan(0.8);
    expect(light / ink.length).toBeLessThan(0.002);
  });

  // on black every cell takes the ink, and a round dot at Gap 0.3 fills pi (0.35 of the cell's short side)^2 of it
  it.each([
    [192, 128, 53], // cells 2.4 pixels across
    [192, 128, 40], // 3.2
    [768, 512, 40], // 12.8
  ])("Dither's round dots ink their own area at %i x %i, Detail %i", async (width, height, detail) => {
    const rows = detail, cols = Math.round((rows * width) / height), cw = width / cols, ch = height / rows;
    const share = (Math.PI * (0.35 * Math.min(cw, ch)) ** 2) / (cw * ch);
    const ink = mean(inkOf(await onGrey("dither", 0, width, height, { detail, gap: 0.3, shape: "round" }), 30, 245));
    expect(Math.abs(ink - share), ink.toFixed(3)).toBeLessThan(0.02);
  });
});
