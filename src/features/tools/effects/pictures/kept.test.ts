import { describe, expect, it } from "vitest";
import { createKept, type ImageStore, type KeptImage, MAX_KEPT, StoreError } from "./kept";

// Your images kept in this browser, over a store in memory that can be made full or missing.

function memoryStore(options: { full?: boolean; missing?: boolean } = {}) {
  const rows = new Map<string, KeptImage>();
  const store: ImageStore & { rows: Map<string, KeptImage>; full: boolean } = {
    rows,
    full: options.full ?? false,
    async all() {
      if (options.missing) throw new StoreError("unavailable");
      return [...rows.values()];
    },
    async put(image) {
      if (options.missing) throw new StoreError("unavailable");
      if (store.full && !rows.has(image.id)) throw new StoreError("full");
      rows.set(image.id, image);
    },
    async remove(id) {
      rows.delete(id);
    },
  };
  return store;
}

const picture = (n: number) => ({ hash: `hash-${n}`, file: new Blob([`file ${n}`]), tile: new Blob([`tile ${n}`]), width: 100 + n, height: 80 });

function setUp(store: ImageStore | null) {
  let clock = 1000, id = 0;
  return createKept(store, { now: () => clock++, newId: () => `i${++id}` });
}

describe("your images kept in this browser", () => {
  it("keeps what you add, newest first, and reads it back after a reload", async () => {
    const store = memoryStore();
    const kept = setUp(store);
    await kept.open();
    await kept.add(picture(1));
    await kept.add(picture(2));
    expect(kept.list().map((i) => i.hash)).toEqual(["hash-2", "hash-1"]);
    const reloaded = setUp(store);
    expect(await reloaded.open()).toEqual({ problem: null });
    expect(reloaded.list().map((i) => i.hash)).toEqual(["hash-2", "hash-1"]);
    expect(reloaded.list()[0]).toMatchObject({ width: 102, height: 80 });
  });

  it(`keeps the last ${MAX_KEPT}: the oldest goes when one more comes`, async () => {
    const store = memoryStore();
    const kept = setUp(store);
    await kept.open();
    for (let n = 1; n <= MAX_KEPT; n++) expect((await kept.add(picture(n))).dropped).toEqual([]);
    const thirteenth = await kept.add(picture(13));
    expect(thirteenth.dropped.map((i) => i.hash)).toEqual(["hash-1"]);
    expect(kept.list()).toHaveLength(MAX_KEPT);
    expect(kept.list().map((i) => i.hash)).not.toContain("hash-1");
    expect(store.rows.size).toBe(MAX_KEPT);
  });

  it("keeps the same picture once: adding it again brings it to the front", async () => {
    const store = memoryStore();
    const kept = setUp(store);
    await kept.open();
    const first = await kept.add(picture(1));
    await kept.add(picture(2));
    const again = await kept.add(picture(1));
    expect(again).toMatchObject({ duplicate: true, stored: true });
    expect(again.image.id).toBe(first.image.id);
    expect(kept.list().map((i) => i.hash)).toEqual(["hash-1", "hash-2"]);
    expect(store.rows.size).toBe(2);
    // the order survives a reload
    const reloaded = setUp(store);
    await reloaded.open();
    expect(reloaded.list().map((i) => i.hash)).toEqual(["hash-1", "hash-2"]);
  });

  it("gives each picture an id of its own that says nothing about it", async () => {
    const kept = setUp(memoryStore());
    await kept.open();
    const { image } = await kept.add(picture(1));
    expect(image.id).toBe("i1");
    expect(image.id).not.toContain(image.hash);
  });

  it("removes one, here and in the store", async () => {
    const store = memoryStore();
    const kept = setUp(store);
    await kept.open();
    const { image } = await kept.add(picture(1));
    await kept.add(picture(2));
    await kept.remove(image.id);
    expect(kept.list().map((i) => i.hash)).toEqual(["hash-2"]);
    expect([...store.rows.values()].map((i) => i.hash)).toEqual(["hash-2"]);
    await kept.remove("not-there"); // nothing happens
    expect(kept.list()).toHaveLength(1);
  });

  it("keeps a picture for this visit when the store is full, and says so", async () => {
    const store = memoryStore();
    const kept = setUp(store);
    await kept.open();
    await kept.add(picture(1));
    store.full = true;
    const added = await kept.add(picture(2));
    expect(added).toMatchObject({ stored: false, problem: "full", duplicate: false });
    expect(kept.list().map((i) => i.hash)).toEqual(["hash-2", "hash-1"]);
    // what was kept before is still there
    expect(store.rows.size).toBe(1);
  });

  it(`loses none of the ${MAX_KEPT} kept when a full store refuses one more`, async () => {
    const store = memoryStore();
    const kept = setUp(store);
    await kept.open();
    for (let n = 1; n <= MAX_KEPT; n++) await kept.add(picture(n));
    store.full = true;
    expect(await kept.add(picture(13))).toMatchObject({ stored: false, problem: "full" });
    const reloaded = setUp(store);
    await reloaded.open();
    expect(reloaded.list()).toHaveLength(MAX_KEPT);
    expect(reloaded.list().map((i) => i.hash)).toContain("hash-1");
  });

  it("works for this visit where the browser keeps nothing", async () => {
    for (const store of [memoryStore({ missing: true }), null]) {
      const kept = setUp(store);
      expect(await kept.open()).toEqual({ problem: "unavailable" });
      const added = await kept.add(picture(1));
      expect(added).toMatchObject({ stored: false, problem: "unavailable" });
      expect(kept.list()).toHaveLength(1);
      await kept.remove(added.image.id);
      expect(kept.list()).toHaveLength(0);
    }
  });

  it("drops anything past the last 12 that a store holds on opening", async () => {
    const store = memoryStore();
    for (let n = 1; n <= MAX_KEPT + 2; n++) store.rows.set(`old${n}`, { ...picture(n), id: `old${n}`, added: n });
    const kept = setUp(store);
    await kept.open();
    expect(kept.list()).toHaveLength(MAX_KEPT);
    expect(kept.list()[0].id).toBe(`old${MAX_KEPT + 2}`);
    expect(store.rows.has("old1")).toBe(false);
    expect(store.rows.has("old2")).toBe(false);
  });
});
