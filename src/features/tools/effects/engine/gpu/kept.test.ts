import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { type Harness, openHarness } from "../testing/browser";

// gpu.kept and gpu.uploadKept: a surface drawn from work an effect keeps between renders (or its data, sent) is lent
// again as it is while it is still spare. A plain target takes such a surface only when no other fits, and a draw into
// it drops it.

let harness: Harness;
beforeAll(async () => {
  harness = await openHarness();
}, 120_000);
afterAll(() => harness?.close());

describe("kept uploads", () => {
  it("lend the surface the data went to while it is spare, and send the data again once it was drawn into", async () => {
    const r = await harness.page.evaluate(() => window.H.keptUploads());
    expect(r.steps).toEqual([
      "a 0", // sent
      "a 0", // lent as it is: the change made behind its back doesn't show
      "a", // taken by a plain target meanwhile, so the data went to b; then a plain target passes over b
      "b 7", // so b is lent as it is
      "b 9", // drawn into in between: sent again
      "a 255", // other data, to the spare surface holding none
    ]);
    expect(r.left).toBe(0);
  });

  it("draw a kept surface once for its anchor and tag, and again for another tag", async () => {
    const r = await harness.page.evaluate(() => window.H.keptSurfaces());
    expect(r).toEqual({ made: 2, same: true, left: 0 });
  });
});
