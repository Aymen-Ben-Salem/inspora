import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import sharp from "sharp";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { TextBlock } from "../design";
import { LOOK_DEFAULTS } from "../text/look";
import { bytesOf, type Harness, openHarness } from "./testing/browser";
import type { Rgba } from "./testing/compare";

// Text blocks through the real worker, in headless Chromium on SwiftShader: the three placements on a flat grey
// picture under Duotone (which turns that grey into one colour of its own), the boxes the stage lays its handles out
// with, a font that won't load, and words in other scripts. The text fonts' DM Mono is served where the media
// storage would serve it; every other text font is missing here.

const W = 192, H = 128, GREY = 128;
type Ended = { status: string; width: number; height: number; pixels: string; texts: { id: string; width: number; height: number }[]; missingFonts: string[] };

let harness: Harness;
beforeAll(async () => {
  harness = await openHarness();
  const grey = await sharp({ create: { width: W, height: H, channels: 3, background: { r: GREY, g: GREY, b: GREY } } }).png().toBuffer();
  harness.serve("/grey.png", grey, "image/png");
  const mono = await readFile(fileURLToPath(new URL("../../../../../public/tools/effects/fonts/dm-mono-400.woff2", import.meta.url)));
  harness.serve("/media/tools/effects/text-fonts/v1/dmmono/dmmono-400.woff2", mono, "font/woff2");
  expect(await harness.page.evaluate(() => window.H.picture({ url: "/grey.png" }))).toMatchObject({ ok: true });
}, 120_000);
afterAll(() => harness?.close());

const DUOTONE = [{ effect: "duotone" }];

async function render(layers: { effect: string }[], texts: Partial<TextBlock>[]): Promise<Ended & { rgba: Rgba }> {
  const [ended] = (await harness.page.evaluate(([l, t]) => window.H.render([{ layers: l, texts: t, width: 192, height: 128, pixels: true }] as never), [layers, texts] as const)) as unknown as Ended[];
  expect(ended.status).toBe("done");
  return { ...ended, rgba: { width: ended.width, height: ended.height, data: bytesOf(ended.pixels) } };
}

const at = (image: Rgba, x: number, y: number) => Array.from(image.data.subarray((y * image.width + x) * 4, (y * image.width + x) * 4 + 3));
/** The pixels outside a centred box (shares of the frame) with a margin around it, and those inside it. */
function split(box: { width: number; height: number }, margin = 2) {
  const outside: [number, number][] = [], inside: [number, number][] = [];
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++) {
      const dx = Math.abs(x + 0.5 - W / 2), dy = Math.abs(y + 0.5 - H / 2);
      if (dx > (box.width * W) / 2 + margin || dy > (box.height * H) / 2 + margin) outside.push([x, y]);
      else if (dx < (box.width * W) / 2 && dy < (box.height * H) / 2) inside.push([x, y]);
    }
  return { outside, inside };
}
const same = (a: number[], b: number[], tolerance = 0) => a.every((v, i) => Math.abs(v - b[i]) <= tolerance);

describe("text blocks in the engine", () => {
  it("sets an Over block in its colour on top of the layers, its font loaded, and nothing else changed", async () => {
    const plain = await render(DUOTONE, []);
    const over = await render(DUOTONE, [{ placement: "over" }]);
    expect(over.missingFonts).toEqual([]);
    expect(over.texts).toEqual([{ id: "t0", width: expect.closeTo(0.8, 6) as number, height: expect.closeTo(0.4, 6) as number }]);
    const { outside, inside } = split(over.texts[0]);
    expect(outside.every(([x, y]) => same(at(over.rgba, x, y), at(plain.rgba, x, y)))).toBe(true);
    const red = inside.filter(([x, y]) => same(at(over.rgba, x, y), [255, 0, 0], 2)).length;
    expect(red).toBeGreaterThan(200);
  });

  it("draws an In block into the picture first, so the layers treat its letters", async () => {
    const plain = await render(DUOTONE, []);
    const into = await render(DUOTONE, [{ placement: "in", colour: "#ffffff" }]);
    const { outside, inside } = split(into.texts[0]);
    expect(outside.every(([x, y]) => same(at(into.rgba, x, y), at(plain.rgba, x, y)))).toBe(true);
    // white letters through Duotone come out in its light ink, never the white they were drawn in
    const treated = inside.filter(([x, y]) => !same(at(into.rgba, x, y), at(plain.rgba, x, y), 8));
    expect(treated.length).toBeGreaterThan(200);
    expect(inside.some(([x, y]) => same(at(into.rgba, x, y), [255, 255, 255], 2))).toBe(false);
  });

  it("shows the layers only within an Inside block's letters, the plain picture around them", async () => {
    const plain = await render(DUOTONE, []);
    const within = await render(DUOTONE, [{ placement: "inside" }]);
    const { outside, inside } = split(within.texts[0]);
    expect(outside.every(([x, y]) => same(at(within.rgba, x, y), [GREY, GREY, GREY], 1))).toBe(true);
    const treated = inside.filter(([x, y]) => same(at(within.rgba, x, y), at(plain.rgba, x, y)) && !same(at(plain.rgba, x, y), [GREY, GREY, GREY], 8));
    expect(treated.length).toBeGreaterThan(200);
    // emptied, an Inside block still keeps the layers to its letters: there are none, so the plain picture
    const empty = await render(DUOTONE, [{ placement: "inside", text: "" }]);
    expect(split({ width: 0, height: 0 }, -1).outside.every(([x, y]) => same(at(empty.rgba, x, y), [GREY, GREY, GREY], 1))).toBe(true);
  });

  it("wraps and turns a block as its layout says, its box the stage's", async () => {
    // DM Mono's letters are 0.6 of its size wide: at 0.4 of 128 px, "HH" takes 61 px of the 77 px the block allows
    const wrapped = await render([], [{ text: "HH HH HH", width: 0.4, line: 1.2 }]);
    expect(wrapped.texts[0].width).toBeCloseTo(0.4);
    expect(wrapped.texts[0].height).toBeCloseTo(0.4 * 1.2 * 3, 5); // three lines of two letters
    const narrow = await render([], [{ text: "HH HH HH", width: 0.3, line: 1.2 }]);
    expect(narrow.texts[0].height).toBeCloseTo(0.4 * 1.2 * 6, 5); // too narrow for "HH": a letter a line
    const turned = await render([], [{ text: "HHHH", rotate: 90, size: 0.2 }]);
    // the letters now run down the middle column, none at the sides they ran along before
    const reds = (x: number) => Array.from({ length: H }, (_, y) => same(at(turned.rgba, x, y), [255, 0, 0], 2)).filter(Boolean).length;
    const columns = Array.from({ length: W }, (_, x) => x);
    const band = 0.2 * H; // the line's height, now across
    const within = columns.filter((x) => Math.abs(x + 0.5 - W / 2) < band / 2).reduce((n, x) => n + reds(x), 0);
    const beyond = columns.filter((x) => Math.abs(x + 0.5 - W / 2) > band / 2 + 2).reduce((n, x) => n + reds(x), 0);
    expect(within).toBeGreaterThan(150);
    expect(beyond).toBe(0);
  });

  it("sets a block whose font won't load in the device's fonts, and says so", async () => {
    const missing = await render([], [{ font: "anton" }]);
    expect(missing.missingFonts).toEqual(["anton"]);
    expect(split(missing.texts[0]).inside.some(([x, y]) => same(at(missing.rgba, x, y), [255, 0, 0], 2))).toBe(true);
  });

  it("draws a block's shadow, glow, outline and background round its letters", async () => {
    const plain = await render([], [{ size: 0.2 }]);
    const box = plain.texts[0];
    const { outside, inside } = split(box);
    const top = H / 2 - (box.height * H) / 2 - 2, bottom = H / 2 + (box.height * H) / 2 + 2;
    const count = (image: Rgba, pixels: [number, number][], colour: number[], tolerance = 40) => pixels.filter(([x, y]) => same(at(image, x, y), colour, tolerance)).length;
    const below = outside.filter(([, y]) => y > bottom), above = outside.filter(([, y]) => y < top);
    // a hard blue shadow, half the type's size down
    const shadow = await render([], [{ size: 0.2, shadow: { ...LOOK_DEFAULTS.shadow, on: true, x: 0, y: 0.5, blur: 0, colour: "#0000ff", opacity: 1 } }]);
    expect(count(plain.rgba, below, [0, 0, 255])).toBe(0);
    expect(count(shadow.rgba, below, [0, 0, 255])).toBeGreaterThan(20);
    expect(count(shadow.rgba, above, [0, 0, 255])).toBe(0);
    // a green glow round the letters, where the plain block has only grey
    const glow = await render([], [{ size: 0.2, glow: { ...LOOK_DEFAULTS.glow, on: true, size: 0.5, strength: 1, colour: "#00ff00" } }]);
    const green = (image: Rgba, pixels: [number, number][]) => pixels.filter(([x, y]) => { const [r, g, b] = at(image, x, y); return g > GREY + 12 && r < g && b < g; }).length;
    expect(green(plain.rgba, inside)).toBe(0);
    expect(green(glow.rgba, inside)).toBeGreaterThan(100);
    // a blue outline round red letters
    const outline = await render([], [{ size: 0.2, outline: { ...LOOK_DEFAULTS.outline, on: true, width: 0.1, colour: "#0000ff" } }]);
    expect(count(outline.rgba, inside, [0, 0, 255])).toBeGreaterThan(50);
    expect(count(outline.rgba, inside, [255, 0, 0], 2)).toBeGreaterThan(30);
    // a green background round the line, wider and taller than its letters
    const backed = await render([], [{ size: 0.2, background: { ...LOOK_DEFAULTS.background, on: true, padding: 0.3, colour: "#00ff00" } }]);
    expect(count(backed.rgba, [...inside, ...outside], [0, 255, 0], 2)).toBeGreaterThan(600);
    expect(count(backed.rgba, above.filter(([, y]) => y > top - 4), [0, 255, 0], 2)).toBeGreaterThan(20);
  });

  it("sets a block with effects at its opacity as one, its lines' backgrounds never darker where they meet", async () => {
    // two lines whose backgrounds overlap round the middle row; left of the letters, only background
    const faded = await render([], [{ size: 0.2, text: "HH\nHH", opacity: 0.5, background: { ...LOOK_DEFAULTS.background, on: true, padding: 0.3, colour: "#00ff00" } }]);
    const x = Math.round(W / 2 - 0.6 * 0.2 * H - 2.5);
    for (const y of [H / 2 - 16, H / 2, H / 2 + 16]) expect(same(at(faded.rgba, x, y), [64, 192, 64], 3)).toBe(true);
  });

  it("gives an Inside block's letters no effects, and sets a block in capitals when asked", async () => {
    const effects = { shadow: { ...LOOK_DEFAULTS.shadow, on: true }, glow: { ...LOOK_DEFAULTS.glow, on: true }, outline: { ...LOOK_DEFAULTS.outline, on: true }, background: { ...LOOK_DEFAULTS.background, on: true } };
    const bare = await render(DUOTONE, [{ placement: "inside" }]);
    const styled = await render(DUOTONE, [{ placement: "inside", ...effects }]);
    expect(Buffer.compare(Buffer.from(styled.rgba.data), Buffer.from(bare.rgba.data))).toBe(0);
    const capitals = await render([], [{ text: "hh", upper: true }]);
    const typed = await render([], [{ text: "HH" }]);
    expect(Buffer.compare(Buffer.from(capitals.rgba.data), Buffer.from(typed.rgba.data))).toBe(0);
  });

  it("sets Arabic, Cyrillic and Chinese in the device's fonts on one line where they fit", async () => {
    for (const text of ["مرحبا", "Привет", "你好世界"]) {
      const other = await render([], [{ text, size: 0.2, width: 1 }]);
      expect(other.texts[0].height).toBeCloseTo(0.2, 5);
      expect(split(other.texts[0]).inside.filter(([x, y]) => same(at(other.rgba, x, y), [255, 0, 0], 40)).length).toBeGreaterThan(20);
    }
  });
});
