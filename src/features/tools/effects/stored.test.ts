import { describe, expect, it } from "vitest";
import { readDesign } from "./stored";

// A design this browser kept as JSON before designs became codes, read back strictly (more in design.test.ts).

describe("a design kept in this browser", () => {
  it("gives each layer an id of its own, as text blocks get", () => {
    const read = readDesign({
      picture: { kind: "library", id: "owl" },
      layers: [{ id: "same", effect: "halftone" }, { id: "same", effect: "dither" }, { effect: "riso" }, { id: "l2", effect: "glitch" }],
      texts: [],
    })!;
    const ids = read.layers.map((l) => l.id);
    expect(read.layers.map((l) => l.effect)).toEqual(["halftone", "dither", "riso", "glitch"]);
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids.slice(0, 3)).toEqual(["same", "samex", "l2"]);
  });
});
