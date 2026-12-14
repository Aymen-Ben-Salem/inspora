import { afterEach, describe, expect, it, vi } from "vitest";
import type { TextBlock } from "../design";
import { createTextFonts, familyOf } from "./text-fonts";
import { fontById } from "../text/fonts";
import { LOOK_DEFAULTS } from "../text/look";

// The worker's text fonts, against stand-ins for the browser's fetch, FontFace and the worker's font set.

type Settle = "load" | "fail" | "never";

function stubFonts(settle: Settle) {
  const requested: string[] = [];
  const added: { family: string; source: unknown }[] = [];
  const pending: (() => void)[] = [];
  class FakeFace {
    constructor(
      readonly family: string,
      readonly source: unknown,
      readonly descriptors: { weight: string },
    ) {}
    load() {
      return Promise.resolve(this);
    }
  }
  // the file's bytes come by fetch (Safari loads no face by address from another origin in a worker)
  const file = { ok: true, status: 200, arrayBuffer: () => Promise.resolve(new ArrayBuffer(8)) };
  vi.stubGlobal("fetch", (url: string) => {
    requested.push(url);
    if (settle === "load") return Promise.resolve(file);
    if (settle === "fail") return Promise.resolve({ ok: false, status: 404 });
    return new Promise((resolve) => pending.push(() => resolve(file)));
  });
  vi.stubGlobal("FontFace", FakeFace);
  vi.stubGlobal("fonts", { add: (face: { family: string; source: unknown }) => added.push(face) });
  return { requested, added, land: () => pending.splice(0).forEach((resolve) => resolve()) };
}

const block = (font: string, weight = 400, text = "Hi"): TextBlock => ({
  id: "t",
  ...LOOK_DEFAULTS,
  text,
  font,
  weight,
  size: 0.1,
  spacing: 0,
  line: 1,
  align: "center",
  rotate: 0,
  opacity: 1,
  colour: "#ffffff",
  x: 0.5,
  y: 0.5,
  width: 0.8,
  placement: "over",
});
const BASE = "https://media.example/";

describe("the worker's text fonts", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it("sets a block in its family under a name of its own, then the device's fonts for what the family lacks", () => {
    const family = familyOf(fontById("anton")!);
    expect(family.startsWith('"Inspora Text anton", ')).toBe(true);
    expect(family).toContain("sans-serif");
    expect(familyOf(fontById("caveat")!)).toContain("cursive");
  });

  it("loads the one file a block's weight needs, once, from the table's address", async () => {
    const { requested, added } = stubFonts("load");
    const fonts = createTextFonts(BASE);
    expect(await fonts.ready([block("poppins", 600), block("poppins", 700), block("inter", 300)])).toEqual([]);
    expect(requested).toEqual([
      "https://media.example/tools/effects/text-fonts/v1/poppins/poppins-700.woff2",
      "https://media.example/tools/effects/text-fonts/v1/inter/inter.woff2",
    ]);
    expect(added.map((f) => f.family)).toEqual(["Inspora Text poppins", "Inspora Text inter"]);
    // each face is made from the fetched bytes, never from an address
    expect(added.every((f) => f.source instanceof ArrayBuffer)).toBe(true);
    await fonts.ready([block("poppins", 700)]);
    expect(requested).toHaveLength(2);
  });

  it("loads nothing for a block with no words", async () => {
    const { requested } = stubFonts("load");
    expect(await createTextFonts(BASE).ready([block("anton", 400, " \n ")])).toEqual([]);
    expect(requested).toEqual([]);
  });

  it("names the families that failed, and asks again only after a rest", async () => {
    vi.useFakeTimers();
    const stub = stubFonts("fail");
    const fonts = createTextFonts(BASE, { rest: 15_000 });
    expect(await fonts.ready([block("anton")])).toEqual(["anton"]);
    expect(await fonts.ready([block("anton")])).toEqual(["anton"]);
    expect(stub.requested).toHaveLength(1);
    vi.advanceTimersByTime(15_001);
    stubFonts("load");
    expect(await fonts.ready([block("anton")])).toEqual([]);
  });

  it("stops waiting for a late file, and says when it lands so the design can be drawn again", async () => {
    vi.useFakeTimers();
    const stub = stubFonts("never");
    const fonts = createTextFonts(BASE, { wait: 1000 });
    const landed = vi.fn();
    fonts.onLanded(landed);
    const late = fonts.ready([block("anton")]);
    await vi.advanceTimersByTimeAsync(1000);
    expect(await late).toEqual(["anton"]);
    stub.land();
    await vi.advanceTimersByTimeAsync(0);
    expect(landed).toHaveBeenCalledTimes(1);
    expect(await fonts.ready([block("anton")])).toEqual([]);
  });

  it("draws in the device's fonts where there is nowhere to load from or nothing to load with", async () => {
    stubFonts("load");
    expect(await createTextFonts("").ready([block("anton")])).toEqual(["anton"]);
    vi.stubGlobal("fonts", undefined);
    expect(await createTextFonts(BASE).ready([block("anton")])).toEqual(["anton"]);
  });
});
