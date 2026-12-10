import { describe, expect, it } from "vitest";
import { shadowPlan } from "./shadow";

// A canvas shadow of blur b is a Gaussian of σ b / 2. blur3's three boxes of radius r blur to σ² = r(r + 1), in the
// small surface's pixels, which are `scale` full pixels each.
const sigmaOf = (plan: { scale: number; radius: number }) => Math.sqrt(plan.radius * (plan.radius + 1)) * plan.scale;

describe("a sheet's shadow", () => {
  it("draws a wide shadow small, blurred to the canvas's σ in full pixels", () => {
    const plan = shadowPlan({ width: 1600, height: 900 }, 900 * 0.025);
    expect(plan.scale).toBeGreaterThan(2);
    expect(plan.radius).toBe(4);
    expect(sigmaOf(plan)).toBeCloseTo(900 * 0.025 / 2, 6);
    expect(plan.width).toBe(Math.ceil(1600 / plan.scale));
    expect(plan.height).toBe(Math.ceil(900 / plan.scale));
  });

  it("draws a narrow shadow at full size, the radius nearest its σ", () => {
    for (const blur of [2, 4, 6, 8.9]) {
      const plan = shadowPlan({ width: 300, height: 200 }, blur);
      expect(plan.scale).toBe(1);
      expect(plan).toMatchObject({ width: 300, height: 200 });
      expect(Math.abs(sigmaOf(plan) - blur / 2)).toBeLessThan(0.75);
    }
  });

  it("keeps a sliver of blur and a tiny frame drawable", () => {
    expect(shadowPlan({ width: 1, height: 1 }, 0)).toEqual({ width: 1, height: 1, scale: 1, radius: 1 });
    expect(shadowPlan({ width: 8, height: 8 }, 4000).width).toBe(1);
  });
});
