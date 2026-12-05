import { describe, expect, it } from "vitest";
import { busiestSpot } from "./stills";

describe("a loupe's spot", () => {
  const picture = (busy: (x: number, y: number) => boolean) => {
    const rgba = new Uint8ClampedArray(60 * 40 * 4);
    for (let y = 0; y < 40; y++) {
      for (let x = 0; x < 60; x++) {
        const v = busy(x, y) ? ((x * 37 + y * 91) % 7) * 36 : 128;
        rgba.set([v, v, v, 255], (y * 60 + x) * 4);
      }
    }
    return rgba;
  };

  it("is where the picture varies most, from the top left", () => {
    expect(busiestSpot(picture((x, y) => x > 36 && y < 18), 60, 40)).toEqual([0.7, 0.3]);
    expect(busiestSpot(picture((x, y) => x < 24 && y > 24), 60, 40)).toEqual([0.3, 0.7]);
  });

  it("prefers an edge between two colours to a wide, smooth ramp of light", () => {
    // a grey ramp over the left half, then an edge between two colours of one brightness at x = 45: the ramp
    // varies more in brightness, but the edge is where an effect's cells and lines show
    const rgba = new Uint8ClampedArray(60 * 40 * 4);
    for (let y = 0; y < 40; y++) {
      for (let x = 0; x < 60; x++) {
        const colour = x < 30 ? [100 + 3 * x, 100 + 3 * x, 100 + 3 * x] : x < 45 ? [190, 190, 190] : [250, 160, 160];
        rgba.set([...colour, 255], (y * 60 + x) * 4);
      }
    }
    expect(busiestSpot(rgba, 60, 40)).toEqual([0.6, 0.5]);
  });

  it("is the middle of a flat picture", () => {
    expect(busiestSpot(picture(() => false), 60, 40)).toEqual([0.5, 0.5]);
  });
});
