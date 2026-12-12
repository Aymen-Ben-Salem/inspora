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
});
