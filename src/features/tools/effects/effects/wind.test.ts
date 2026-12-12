import { describe, expect, it } from "vitest";
import { half } from "./wind";

// Long exposure's streams go to the GPU as 16-bit floats.

/** A 16-bit float's value. */
const valueOf = (h: number) => (h === 0 ? 0 : 2 ** ((h >> 10) - 15) * (1 + (h & 1023) / 1024));

describe("half", () => {
  it("writes whole values exactly", () => {
    expect(half(1)).toBe(0x3c00);
    expect(half(0.5)).toBe(0x3800);
    expect(half(2)).toBe(0x4000);
    expect(half(0)).toBe(0);
  });

  it("rounds to the nearest of its 11 bits", () => {
    for (const v of [0.0007, 0.0131, 0.3, 0.999, 1.0004, 3.7, 41.5, 6000]) expect(Math.abs(valueOf(half(v)) - v) / v).toBeLessThanOrEqual(2 ** -11);
  });

  it("drops what no Strength can show and stops at the largest", () => {
    expect(half(5e-5)).toBe(0);
    expect(half(1e9)).toBe(0x7bff);
  });
});
