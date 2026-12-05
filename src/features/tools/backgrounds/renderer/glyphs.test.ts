import { describe, expect, it } from "vitest";
import { effectById } from "../effects";
import { EDGE_GLYPHS, GLYPH_SETS, asciiCell } from "./glyphs";

describe("ASCII's glyph cells", () => {
  it("are a share of the frame's height, so an export has the stage's cells, and never under 12 pixels", () => {
    const stage = asciiCell(0.4, 1080);
    const export4k = asciiCell(0.4, 2160);
    expect(stage).toEqual({ width: 24, height: 40 });
    expect(export4k.height / stage.height).toBeCloseTo(2, 1);
    expect(asciiCell(0, 300)).toEqual({ width: 7, height: 12 });
    expect(asciiCell(1, 1000)).toEqual({ width: 42, height: 70 });
  });

  it("are glyph-proportioned: 0.6 as wide as tall", () => {
    for (const height of [400, 720, 1137, 2160]) {
      for (const size of [0, 0.4, 1]) {
        const cell = asciiCell(size, height);
        expect(cell.width).toBe(Math.floor(cell.height * 0.6));
      }
    }
  });
});

describe("ASCII's glyph sets", () => {
  it("match the Set mode's options and end in four edge glyphs", () => {
    expect(GLYPH_SETS).toHaveLength(effectById("ascii")!.modes[0].options.length);
    expect(EDGE_GLYPHS).toEqual(["|", "\\", "-", "/"]);
    for (const set of GLYPH_SETS) expect(set[0]).toBe(" "); // the darkest step is blank
  });

  it("step Braille up one dot at a time, and Blocks through the four shades", () => {
    const dots = [...GLYPH_SETS[3]].map((glyph) => (glyph === " " ? 0 : (glyph.codePointAt(0)! - 0x2800).toString(2).split("1").length - 1));
    expect(dots).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8]);
    expect([...GLYPH_SETS[2]].map((glyph) => glyph.codePointAt(0)!.toString(16))).toEqual(["20", "2591", "2592", "2593", "2588"]);
  });
});
