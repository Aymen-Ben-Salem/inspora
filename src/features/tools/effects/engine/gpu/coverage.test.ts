import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { type Harness, openHarness } from "../testing/browser";

// gpu.coverage: polygons filled in a multisampled buffer and resolved into a target. Run in headless Chromium on
// SwiftShader, the tests' GPU, where a resolve into a target taken back from the spare ones came out empty or stale
// when another fill followed before it was used (Iron filings' buckets, four fills in a row, drew differently each time).

let harness: Harness;
beforeAll(async () => {
  harness = await openHarness();
}, 120_000);
afterAll(() => harness?.close());

const W = 40, H = 30;
const rect = (x0: number, y0: number, x1: number, y1: number) => [x0, y0, x1, y0, x1, y1, x0, y1];

describe("coverage", () => {
  it("fills each shape of several in a row, on new surfaces and on surfaces used before", async () => {
    const shapes = [rect(2, 2, 12, 12), rect(20, 4, 36, 10), rect(5, 18, 30, 28), rect(0, 0, 40, 30)];
    const [fresh, again] = await harness.page.evaluate(([w, h, s]) => window.H.coverageRounds(w, h, s), [W, H, shapes] as const);
    expect(fresh).toEqual([100, 96, 250, 1200]);
    expect(again).toEqual(fresh);
  });

  // A fill makes a multisampled colour and stencil buffer, and checking them waits on the GPU: a fill of a size made
  // lately takes its buffer back. Iron filings fills at three sizes a render, and on a tall portrait its plain targets
  // given back between fills pushed past the spare budget, which let the full size's buffer go before every fill.
  it("keeps the buffers of the last three sizes it filled", async () => {
    const made = await harness.page.evaluate(() => window.H.fillsMade([[32, 32], [48, 48], [64, 64], [32, 32], [48, 48]], 64 * 2 ** 20, 0));
    expect(made.slice(0, 3).every((m) => m > 0)).toBe(true);
    expect(made.slice(3)).toEqual([0, 0]);
  });

  it("lets plain spare targets go before a fill's buffers when the spare budget is passed", async () => {
    // a 64 × 64 fill takes 32 to 160 KiB (4 or 8 samples, a colour byte and one to four of stencil each), under the
    // budget; its twelve plain targets 192 KiB, which pass it with the fill
    const made = await harness.page.evaluate(() => window.H.fillsMade([[64, 64], [64, 64]], 200 * 2 ** 10, 12));
    expect(made[0]).toBeGreaterThan(0);
    expect(made[1]).toBe(0);
  });
});
