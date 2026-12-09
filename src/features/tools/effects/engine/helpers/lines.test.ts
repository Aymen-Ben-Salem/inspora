import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { bytesOf, type Harness, openHarness } from "../testing/browser";
import { difference, type Rgba, stored } from "../testing/compare";

// The shared line screen on the GPU: each style on the test card in ink on paper, against stored results.

const W = 192, H = 128;
type Look = { style: "straight" | "wave" | "hatch"; detail: number; angle: number };
const CASES: [string, Look][] = [
  ["lines-straight", { style: "straight", detail: 40, angle: 0 }],
  ["lines-straight-turned", { style: "straight", detail: 30, angle: 35 }],
  ["lines-wave", { style: "wave", detail: 36, angle: 0 }],
  ["lines-hatch", { style: "hatch", detail: 30, angle: 45 }],
];

let harness: Harness;
beforeAll(async () => {
  harness = await openHarness();
}, 120_000);
afterAll(() => harness?.close());

async function draw(look: Look): Promise<Rgba> {
  return { width: W, height: H, data: bytesOf(await harness.page.evaluate(([l, w, h]) => window.H.lines(l, w, h), [look, W, H] as const)) };
}

describe("lines()", () => {
  it.each(CASES)("%s draws as stored", async (name, look) => {
    const out = await draw(look);
    const diff = difference(out, await stored(fileURLToPath(new URL(`./results/${name}.png`, import.meta.url)), out));
    expect(diff.mean).toBeLessThan(1);
    expect(diff.off).toBeLessThan(0.005);
    expect(harness.errors).toEqual([]);
  });

  it("puts more ink where the picture is darker", async () => {
    const out = await draw({ style: "straight", detail: 40, angle: 0 });
    // the card's grey ramp runs along its bottom from black on the left to white on the right
    const ink = (x0: number, x1: number) => {
      let sum = 0, n = 0;
      for (let y = H - 14; y < H - 4; y++) for (let x = x0; x < x1; x++, n++) sum += 255 - out.data[(y * W + x) * 4 + 1];
      return sum / n;
    };
    expect(ink(20, 50)).toBeGreaterThan(ink(140, 170));
  });
});
