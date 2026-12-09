import { describe, expect, it } from "vitest";
import { LINEAR, oklabOfBytes, srgbByte, unlab } from "./oklab";

describe("OKLab", () => {
  it("turns back into the sRGB bytes it came from, within a byte", () => {
    const colours: [number, number, number][] = [[0, 0, 0], [255, 255, 255], [242, 237, 227], [23, 48, 94], [201, 162, 79], [255, 0, 0], [0, 255, 0], [0, 0, 255], [128, 128, 128]];
    for (const c of colours) {
      const back = unlab(...oklabOfBytes(...c));
      back.forEach((v, i) => expect(Math.abs(v - c[i]), `${c} channel ${i}`).toBeLessThanOrEqual(1));
    }
  });

  it("writes linear light as the sRGB byte at or just under it", () => {
    for (let i = 0; i < 256; i++) expect(i - srgbByte(LINEAR[i])).toBeOneOf([0, 1]);
    expect(srgbByte(-0.5)).toBe(0);
    expect(srgbByte(2)).toBe(255);
  });

  it("clamps a colour outside sRGB", () => {
    const [r, g, b] = unlab(0.7, 0.4, -0.4);
    for (const v of [r, g, b]) expect(v === Math.round(v) && v >= 0 && v <= 255).toBe(true);
  });
});
