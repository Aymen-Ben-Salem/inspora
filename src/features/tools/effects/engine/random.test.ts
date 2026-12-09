import { describe, expect, it } from "vitest";
import { mulberry32 } from "./random";

describe("mulberry32", () => {
  it("gives the same stream for the same seed, and another for another seed", () => {
    const a = mulberry32(7), b = mulberry32(7), c = mulberry32(8);
    const take = (next: () => number) => Array.from({ length: 8 }, next);
    const first = take(a);
    expect(take(b)).toEqual(first);
    expect(take(c)).not.toEqual(first);
  });

  it("keeps to the published generator's values, so a layout drawn from a seed never moves", () => {
    // mulberry32 (Tommy Ettinger, public domain): its first three values for seed 1 and for seed 99
    const one = mulberry32(1), ninetyNine = mulberry32(99);
    expect([one(), one(), one()].map((v) => Math.round(v * 2 ** 32))).toEqual([2693262067, 11749833, 2265367787]);
    expect([ninetyNine(), ninetyNine(), ninetyNine()].map((v) => Math.round(v * 2 ** 32))).toEqual([1118692146, 3456687457, 2323025554]);
  });

  it("stays in [0, 1) and spreads evenly", () => {
    const next = mulberry32(31), bins = new Array(10).fill(0);
    for (let i = 0; i < 20000; i++) {
      const v = next();
      expect(v).toBeGreaterThanOrEqual(0);
      expect(v).toBeLessThan(1);
      bins[Math.floor(v * 10)]++;
    }
    for (const n of bins) expect(Math.abs(n - 2000)).toBeLessThan(200);
  });
});
