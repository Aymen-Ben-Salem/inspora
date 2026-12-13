import { describe, expect, it } from "vitest";
import { PALETTE_POOL } from "../../color/palette-pool";
import { CREDITED_POSTS } from "./credited";
import { WORK_PRESETS } from "./works";

describe("credited works from the catalog", () => {
  it("asks for every post the tool credits, once: the 34 work presets, the pool's 107 palettes (Remix draws on them all) and two looks' works", () => {
    for (const p of WORK_PRESETS) expect(CREDITED_POSTS).toContain(p.post);
    for (const p of PALETTE_POOL) expect(CREDITED_POSTS).toContain(p.post);
    expect(CREDITED_POSTS).toEqual(expect.arrayContaining(["moving-mountains", "voice-model"]));
    expect(new Set(CREDITED_POSTS).size).toBe(CREDITED_POSTS.length);
    expect(CREDITED_POSTS).toHaveLength(116);
  });
});
