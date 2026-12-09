import { describe, expect, it } from "vitest";
import { ARCHIVE_PALETTES } from "../../color/archive-palettes";
import { CREDITED_POSTS } from "./credited";
import { WORK_PRESETS } from "./works";

describe("credited works from the catalog", () => {
  it("asks for every post the tool credits, once: the 34 work presets, 23 palettes and two looks' works", () => {
    for (const p of WORK_PRESETS) expect(CREDITED_POSTS).toContain(p.post);
    for (const p of ARCHIVE_PALETTES) expect(CREDITED_POSTS).toContain(p.post);
    expect(CREDITED_POSTS).toEqual(expect.arrayContaining(["moving-mountains", "voice-model"]));
    expect(new Set(CREDITED_POSTS).size).toBe(CREDITED_POSTS.length);
    expect(CREDITED_POSTS).toHaveLength(39);
  });
});
