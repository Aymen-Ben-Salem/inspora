import { describe, expect, it } from "vitest";
import { defaultValues } from "../design";
import { effectById } from "../table";
import { settleValues } from "./values";

const dither = effectById("dither")!;
const halftone = effectById("halftone")!;

describe("a layer's values as the engine draws them", () => {
  it("fills in every default", () => {
    expect(settleValues(dither, {})).toEqual(defaultValues(dither));
  });

  it("clamps numbers to their range and step, and drops what isn't a number", () => {
    expect(settleValues(dither, { detail: 9999 }).detail).toBe(640);
    expect(settleValues(dither, { detail: 120.4 }).detail).toBe(120);
    expect(settleValues(dither, { gap: 0.123 }).gap).toBe(0.12);
    expect(settleValues(dither, { detail: "lots" }).detail).toBe(240);
    expect(settleValues(dither, { detail: Number.NaN }).detail).toBe(240);
  });

  it("keeps only options the effect has and the engine can draw", () => {
    expect(settleValues(dither, { method: "floyd" }).method).toBe("floyd");
    expect(settleValues(dither, { method: "magic" }).method).toBe("bayer");
    expect(settleValues(dither, { method: "blue" }).method).toBe("bayer"); // ticket 08 builds it
    expect(settleValues(dither, { retro: "eink" }).retro).toBe("inks");
  });

  it("cuts text to its length in characters, never through one", () => {
    const word = settleValues(effectById("ascii")!, { word: "🙂".repeat(30) }).word as string;
    expect([...word]).toEqual(Array(24).fill("🙂"));
  });

  it("checks colours and the Custom or Original switch", () => {
    expect(settleValues(halftone, { ink: "#FF0000", paper: "red" })).toMatchObject({ ink: "#ff0000", paper: "#efebe2" });
    expect(settleValues(halftone, { colour: "image" }).colour).toBe("image");
    expect(settleValues(halftone, { colour: "rainbow" }).colour).toBe("ink");
  });
});
