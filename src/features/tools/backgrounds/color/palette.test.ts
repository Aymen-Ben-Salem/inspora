import { describe, expect, it } from "vitest";
import { hexToOklab } from "./oklab";
import {
  MAX_COLOURS,
  MIN_COLOURS,
  addColour,
  coloursAllFrom,
  removeColour,
  reverseColours,
  sameColourSet,
  setColour,
  shufflesLight,
  swatches,
  toHex,
  toggleLock,
} from "./palette";

const FOLIO = ["#d9d4cb", "#e9e5dd", "#f4f1ea", "#fbfaf6"];

describe("swatches", () => {
  it("holds 2 to 6 colours, as Marko's tool did", () => {
    expect([MIN_COLOURS, MAX_COLOURS]).toEqual([2, 6]);
    let s = swatches(FOLIO);
    for (let i = 0; i < 5; i++) s = addColour(s);
    expect(s.colours).toHaveLength(6);
    for (let i = 0; i < 6; i++) s = removeColour(s, 0);
    expect(s.colours).toHaveLength(2);
  });

  it("adds a colour a step from the last: darker after a light one, lighter after a dark one, a little less colourful", () => {
    const afterLight = addColour(swatches(["#111111", "#fbfaf6"])).colours[2];
    expect(hexToOklab(afterLight)[0]).toBeLessThan(hexToOklab("#fbfaf6")[0] - 0.15);
    const afterDark = addColour(swatches(["#fbfaf6", "#3a0608"])).colours[2];
    expect(hexToOklab(afterDark)[0]).toBeGreaterThan(hexToOklab("#3a0608")[0] + 0.1);
    const chroma = (hex: string) => Math.hypot(hexToOklab(hex)[1], hexToOklab(hex)[2]);
    expect(chroma(afterDark)).toBeLessThan(chroma("#3a0608"));
  });

  it("keeps each lock with its colour when one is removed or the order reversed", () => {
    let s = toggleLock(swatches(["#111111", "#222222", "#333333", "#444444"]), 2); // #333333 locked
    s = removeColour(s, 0);
    expect(s.colours[s.locks.indexOf(true)]).toBe("#333333");
    s = reverseColours(s);
    expect(s.colours).toEqual(["#444444", "#333333", "#222222"]);
    expect(s.locks).toEqual([false, true, false]);
    s = addColour(s);
    expect(s.locks).toEqual([false, true, false, false]);
    s = setColour(s, 1, "#abc");
    expect(s.colours[1]).toBe("#aabbcc");
    expect(s.locks[1]).toBe(true);
  });

  it("reads hex codes with or without # and in 3 or 6 digits, and nothing else", () => {
    expect(toHex("#ABC")).toBe("#aabbcc");
    expect(toHex("a9d6ff")).toBe("#a9d6ff");
    expect(toHex(" #F4E9DC ")).toBe("#f4e9dc");
    for (const bad of ["#12345", "#a9d6ffh", "red", "", "#1234567"]) expect(toHex(bad)).toBeNull();
    expect(setColour(swatches(FOLIO), 0, "nope").colours).toEqual(FOLIO);
  });

  it("tells a light palette (Shuffle keeps it light) from the rest", () => {
    expect(shufflesLight(FOLIO)).toBe(true);
    expect(shufflesLight(["#0b0420", "#5b1bd6", "#ff3d8b", "#ffb03a", "#fff1d6"])).toBe(false);
  });

  it("compares colours as a set, and checks that colours all come from a palette", () => {
    expect(sameColourSet(FOLIO, [...FOLIO].reverse())).toBe(true);
    expect(sameColourSet(FOLIO, FOLIO.slice(1))).toBe(false);
    expect(coloursAllFrom(FOLIO.slice(1), FOLIO)).toBe(true);
    expect(coloursAllFrom(["#D9D4CB", "#e9e5dd"], FOLIO)).toBe(true);
    expect(coloursAllFrom([...FOLIO.slice(1), "#000000"], FOLIO)).toBe(false);
  });
});
