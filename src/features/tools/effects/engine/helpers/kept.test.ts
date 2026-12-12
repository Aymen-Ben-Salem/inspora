import { describe, expect, it } from "vitest";
import { type Kept, keptFor, keptLaidOut } from "./kept";

describe("keptFor", () => {
  it("makes a value once a grid and key, and keeps the last used", () => {
    const store: Kept<string> = new WeakMap(), grid = new Uint8Array(4), made: string[] = [];
    const ask = (key: string) => keptFor(store, grid, key, () => (made.push(key), `value ${key}`), 2);
    expect(ask("a")).toBe("value a");
    ask("b");
    expect(ask("a")).toBe("value a"); // kept, and now the last used
    ask("c"); // past two: b, used longest ago, goes
    ask("a");
    ask("b");
    expect(made).toEqual(["a", "b", "c", "b"]);
  });

  it("keeps each grid's values apart", () => {
    const store: Kept<number> = new WeakMap(), one = new Uint8Array(4), two = new Uint8Array(4);
    keptFor(store, one, "k", () => 1);
    expect(keptFor(store, two, "k", () => 2)).toBe(2);
    expect(keptFor(store, one, "k", () => 3)).toBe(1);
  });
});

describe("keptLaidOut", () => {
  it("lays out once a grid and key, and keeps nothing from a layout that stopped", async () => {
    const store: Kept<string> = new WeakMap(), grid = new Uint8Array(4);
    let made = 0;
    const stopped = keptLaidOut(store, grid, "a", async () => {
      throw new Error("stopped at a checkpoint");
    });
    await expect(stopped).rejects.toThrow("stopped");
    expect(await keptLaidOut(store, grid, "a", async () => `laid ${++made}`)).toBe("laid 1");
    expect(await keptLaidOut(store, grid, "a", async () => `laid ${++made}`)).toBe("laid 1");
    expect(made).toBe(1);
  });
});
