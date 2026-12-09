import { afterEach, describe, expect, it, vi } from "vitest";

// The worker's font loading, against stand-ins for the browser's FontFace and the worker's font set.

type Settle = "load" | "fail" | "never";

function stubFonts(settle: Settle) {
  const added: { family: string; weight: string }[] = [];
  const fonts = { add: (face: { family: string; weight: string }) => added.push(face) };
  let land: () => void = () => {};
  class FakeFace {
    constructor(
      readonly family: string,
      readonly source: string,
      readonly descriptors: { weight: string },
    ) {}
    get weight() {
      return this.descriptors.weight;
    }
    load() {
      if (settle === "load") return Promise.resolve(this);
      if (settle === "fail") return Promise.reject(new Error("404"));
      return new Promise<this>((resolve) => {
        const before = land;
        land = () => (before(), resolve(this));
      });
    }
  }
  vi.stubGlobal("FontFace", FakeFace);
  vi.stubGlobal("fonts", fonts);
  return { added, land: () => land() };
}

const load = async () => (await import("./fonts")).monoFamily;

describe("monoFamily", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.resetModules();
    vi.useRealTimers();
  });

  it("draws in DM Mono once both weights are in, loading the files once", async () => {
    const { added } = stubFonts("load");
    const monoFamily = await load();
    const family = await monoFamily();
    expect(family.startsWith('"Inspora Effects Mono", ')).toBe(true);
    expect(family.endsWith("monospace")).toBe(true);
    expect(added.map((face) => face.weight).sort()).toEqual(["400", "500"]);
    await monoFamily();
    expect(added).toHaveLength(2);
  });

  it("falls back to the system's monospace when a file can't load", async () => {
    stubFonts("fail");
    const family = await (await load())();
    expect(family.startsWith("ui-monospace")).toBe(true);
  });

  it("falls back to the system's monospace where there is no font set", async () => {
    vi.stubGlobal("fonts", undefined);
    const family = await (await load())();
    expect(family.startsWith("ui-monospace")).toBe(true);
  });

  it("draws with the fallback while the font is late, then in DM Mono once it lands", async () => {
    vi.useFakeTimers();
    const { land } = stubFonts("never");
    const monoFamily = await load();
    const late = monoFamily(1000);
    await vi.advanceTimersByTimeAsync(1000);
    expect((await late).startsWith("ui-monospace")).toBe(true);
    land();
    await vi.advanceTimersByTimeAsync(0);
    expect((await monoFamily(1000)).startsWith('"Inspora Effects Mono"')).toBe(true);
  });
});
