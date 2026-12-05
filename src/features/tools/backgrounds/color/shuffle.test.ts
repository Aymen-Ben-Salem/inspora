import { describe, expect, it } from "vitest";
import { chromaOf, hexToOklab, hueOf, oklchToHex } from "./oklab";
import { type Swatches, swatches, toggleLock } from "./palette";
import { schemePalette, shuffleColours } from "./shuffle";

/** A seeded source of random numbers (mulberry32), so every run of the tests sees the same palettes. */
function seeded(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const LIGHT = {
  folio: ["#d9d4cb", "#e9e5dd", "#f4f1ea", "#fbfaf6"],
  petal: ["#f4efe9", "#e79cc8", "#a6d86a", "#b9c8ee", "#f3c58e"],
  window: ["#eef0f3", "#c8d3e6", "#f0d9cf", "#fafafa"],
};
const BOLD = { drift: ["#0b0420", "#5b1bd6", "#ff3d8b", "#ffb03a", "#fff1d6"], ember: ["#2e0a08", "#4a0e0a", "#9a2010", "#e04a20", "#f59a70", "#fff0e0"] };
const L = (hex: string) => hexToOklab(hex)[0];
const isHex = (hex: string) => /^#[0-9a-f]{6}$/.test(hex);

describe("Shuffle", () => {
  it("keeps a light palette light: every new colour at OKLab lightness 0.78 or more, in thousands of shuffles", () => {
    for (const [name, colours] of Object.entries(LIGHT)) {
      const random = seeded(name.length * 7919);
      for (let i = 0; i < 1500; i++) {
        const next = shuffleColours(swatches(colours), random);
        for (const colour of next.colours) expect(L(colour), `${name} shuffle ${i}: ${next.colours.join(" ")}`).toBeGreaterThanOrEqual(0.78);
      }
    }
  });

  it("keeps the lightness each scheme asks for exactly, by giving up chroma rather than clipping", () => {
    const random = seeded(42);
    for (let i = 0; i < 400; i++) {
      for (const light of [true, false]) {
        for (const [l, c, h] of schemePalette(5, light, random)) {
          const lightness = Math.min(1, Math.max(0, l));
          expect(Math.abs(L(oklchToHex(l, c, h)) - lightness)).toBeLessThan(0.006);
        }
      }
    }
  });

  it("gives 3 to 5 valid colours without a lock, and a palette that looks new", () => {
    const random = seeded(7);
    let differentEnough = 0;
    for (let i = 0; i < 600; i++) {
      const from = [LIGHT.folio, BOLD.drift, BOLD.ember, ["#000000", "#ffffff"]][i % 4];
      const next = shuffleColours(swatches(from), random);
      expect(next.colours.length).toBe(Math.max(3, Math.min(5, from.length)));
      expect(next.locks).toEqual(next.colours.map(() => false));
      expect(next.colours.every(isHex)).toBe(true);
      const moved = next.colours.reduce((sum, c, k) => {
        const [a, b] = [hexToOklab(c), hexToOklab(from[k % from.length])];
        return sum + Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
      }, 0) / next.colours.length;
      if (moved >= (from === LIGHT.folio ? 0.03 : 0.12)) differentEnough++;
    }
    expect(differentEnough).toBeGreaterThan(590);
  });

  it("keeps locked colours in their places and the count as it is", () => {
    const random = seeded(99);
    let s: Swatches = toggleLock(toggleLock(swatches(BOLD.ember), 1), 4);
    for (let i = 0; i < 200; i++) {
      s = shuffleColours(s, random);
      expect(s.colours).toHaveLength(6);
      expect(s.colours[1]).toBe("#4a0e0a");
      expect(s.colours[4]).toBe("#f59a70");
      expect(s.locks).toEqual([false, true, false, false, true, false]);
    }
  });

  it("turns the new colours round to the first locked colour's hue", () => {
    // The same shuffle with the locked colour turned 1.5 rad round the wheel gives the same palette turned with it.
    const lockedAt = (h: number) => toggleLock(swatches(["#f6f4ef", oklchToHex(0.86, 0.05, h), "#f8f6f2", "#fbfaf6"]), 1);
    let followed = 0;
    let compared = 0;
    for (let i = 0; i < 300; i++) {
      const [a, b] = [shuffleColours(lockedAt(-1.2), seeded(i)), shuffleColours(lockedAt(0.3), seeded(i))];
      const turns = a.colours.flatMap((colour, k) => {
        const [p, q] = [hexToOklab(colour), hexToOklab(b.colours[k])];
        return k === 1 || chromaOf(p) < 0.04 || chromaOf(q) < 0.04 ? [] : [Math.atan2(Math.sin(hueOf(q) - hueOf(p)), Math.cos(hueOf(q) - hueOf(p)))];
      });
      if (turns.length === 0) continue;
      compared++;
      if (turns.every((turn) => Math.abs(turn - 1.5) < 0.15)) followed++;
    }
    expect(compared).toBeGreaterThan(100);
    expect(followed / compared).toBeGreaterThan(0.95);
  });

  it("leaves a grey lock's palette its own hues (a grey has none to turn to)", () => {
    const random = seeded(11);
    const next = shuffleColours(toggleLock(swatches(BOLD.drift), 0), random);
    expect(next.colours[0]).toBe("#0b0420");
    const grey = shuffleColours(toggleLock(swatches(["#808080", "#ff3d8b", "#ffb03a"]), 0), seeded(3));
    expect(grey.colours[0]).toBe("#808080");
    expect(grey.colours.every(isHex)).toBe(true);
  });
});
