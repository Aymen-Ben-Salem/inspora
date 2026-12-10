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

/** The module, fresh, with the RenderError class it throws (each test loads its own copy). */
const load = async () => {
  const [{ monoFamily }, { RenderError }] = await Promise.all([import("./fonts"), import("../errors")]);
  return { monoFamily, RenderError };
};

describe("monoFamily", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.resetModules();
    vi.useRealTimers();
  });

  it("draws in DM Mono once both weights are in, loading the files once", async () => {
    const { added } = stubFonts("load");
    const { monoFamily } = await load();
    const family = await monoFamily();
    expect(family.startsWith('"Inspora Effects Mono", ')).toBe(true);
    expect(family.endsWith("monospace")).toBe(true);
    expect(added.map((face) => face.weight).sort()).toEqual(["400", "500"]);
    await monoFamily();
    expect(added).toHaveLength(2);
  });

  it("fails the render with words for the person when a file can't load, and loads the files again next time", async () => {
    stubFonts("fail");
    const { monoFamily, RenderError } = await load();
    await expect(monoFamily()).rejects.toBeInstanceOf(RenderError);
    const { added } = stubFonts("load");
    expect((await monoFamily()).startsWith('"Inspora Effects Mono", ')).toBe(true);
    expect(added).toHaveLength(2);
  });

  it("fails the render where the worker has no font set", async () => {
    stubFonts("load");
    vi.stubGlobal("fonts", undefined);
    const { monoFamily, RenderError } = await load();
    await expect(monoFamily()).rejects.toBeInstanceOf(RenderError);
  });

  it("fails the render while the files are late, then draws in DM Mono once they land", async () => {
    vi.useFakeTimers();
    const { land } = stubFonts("never");
    const { monoFamily, RenderError } = await load();
    const late = expect(monoFamily(1000)).rejects.toBeInstanceOf(RenderError);
    await vi.advanceTimersByTimeAsync(1000);
    await late;
    land();
    await vi.advanceTimersByTimeAsync(0);
    expect((await monoFamily(1000)).startsWith('"Inspora Effects Mono"')).toBe(true);
  });
});
