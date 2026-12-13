import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { encodeDesign } from "../backgrounds/code/link";
import { DEFAULT_PRESET, HOUSE_PRESETS, presetDesign } from "../backgrounds/presets";
import type { ToolsLimits } from "../access";
import { createToolsTestDatabase } from "../test-database";
import { decodeDesign as decodeEffects, encodeDesign as encodeEffects } from "../effects/code/link";
import { initialDesign } from "../effects/design";
import { EFFECTS_FORMAT } from "../effects/format";
import { designFormat } from "../formats";
import type { DesignFormat, DesignFormats } from "./format";
import { deleteAccountDesigns } from "./repository";
import { type DesignsAccount, deleteSavedDesign, renameSavedDesign, saveDesign, savedDesigns } from "./service";

let db: Awaited<ReturnType<typeof createToolsTestDatabase>>;
let clock = new Date("2026-12-06T12:00:00Z");
beforeAll(async () => {
  db = await createToolsTestDatabase(() => clock);
}, 60_000);
afterAll(async () => db?.close());
beforeEach(async () => {
  clock = new Date("2026-12-06T12:00:00Z");
  await db.reset();
});

const limits = (savedDesigns: number): ToolsLimits => ({ savedDesigns, shareLinks: { perHour: 30, perDay: 200 } });
const ana: DesignsAccount = { userId: "user_ana", limits: limits(500) };
const ben: DesignsAccount = { userId: "user_ben", limits: limits(500) };
const codeOf = (index: number) => encodeDesign({ ...presetDesign(HOUSE_PRESETS[index]), frame: "fill", origin: { preset: HOUSE_PRESETS[index].id, palette: null } });
const folio = codeOf(0);
const save = (account: DesignsAccount, input: Record<string, unknown>) => saveDesign(db.data, account, { tool: "backgrounds", name: "Folio", code: folio, ...input }, designFormat);
const rows = async () => (await db.sql("select user_id, name, settings from tool_designs order by created_at")).rows as { user_id: string; name: string; settings: unknown }[];

describe("saved designs", () => {
  it("keeps any tool's designs through a format of its own, with colour locks matched to its colours", async () => {
    // A stand-in tool: a code is a word and its colours ("glass-ffffff-000000").
    const glass: DesignFormat = {
      maxCodeLength: 32,
      read: (code) => (/^[a-z]+(-[0-9a-f]{6})*$/.test(code) ? { code, colours: code.split("-").length - 1, credited: [], title: () => "Glass" } : null),
    };
    const formats: DesignFormats = (tool) => (tool === "effects" ? glass : null);
    const kept = await saveDesign(db.data, ana, { tool: "effects", name: "Glass", code: "glass-ffffff-000000", locks: [true, false] }, formats);
    expect(kept).toMatchObject({ ok: true, design: { name: "Glass", code: "glass-ffffff-000000", locks: [true, false] } });
    expect(await saveDesign(db.data, ana, { tool: "effects", name: "Glass", code: "glass-ffffff", locks: [true, false] }, formats)).toEqual({ ok: false, reason: "invalid" });
    expect(await saveDesign(db.data, ana, { tool: "effects", name: "Glass", code: "Glass!" }, formats)).toEqual({ ok: false, reason: "invalid" });
    const listed = await savedDesigns(db.data, ana, "effects", formats);
    expect(listed.ok && listed.designs.map((d) => d.code)).toEqual(["glass-ffffff-000000"]);
    const id = kept.ok ? kept.design.id : "";
    expect(await renameSavedDesign(db.data, ana, { tool: "effects", id, name: "Clear glass" }, formats)).toMatchObject({ ok: true, design: { id, name: "Clear glass" } });
    // A tool without a format keeps nothing.
    const none: DesignFormats = () => null;
    expect(await savedDesigns(db.data, ana, "effects", none)).toEqual({ ok: true, designs: [] });
    expect(await saveDesign(db.data, ana, { tool: "effects", name: "Glass", code: "glass-ffffff" }, none)).toEqual({ ok: false, reason: "invalid" });
  });

  it("keeps Image Effects designs as its decoder reads them, and refuses any code it refuses", async () => {
    const design = { ...initialDesign(), framing: { x: 0.123456, y: 0, zoom: 1.5 } };
    const kept = await saveDesign(db.data, ana, { tool: "effects", name: "Halftone", code: encodeEffects(design) }, designFormat);
    // stored as the encoder writes it back: here, the framing to four places
    const canonical = encodeEffects(decodeEffects(encodeEffects(design))!);
    expect(kept).toMatchObject({ ok: true, design: { name: "Halftone", code: canonical, locks: null } });
    expect((await rows())[0].settings).toEqual({ v: 1, code: canonical });
    const code = encodeEffects(design);
    for (const bad of [code.slice(0, -2), `${code}AA`, folio, "A".repeat(EFFECTS_FORMAT.maxCodeLength + 1), "<script>"]) {
      expect(await saveDesign(db.data, ana, { tool: "effects", name: "Bad", code: bad }, designFormat), bad.slice(0, 20)).toEqual({ ok: false, reason: "invalid" });
    }
    // Image Effects keeps no colour locks
    expect(await saveDesign(db.data, ana, { tool: "effects", name: "Locked", code, locks: [true] }, designFormat)).toEqual({ ok: false, reason: "invalid" });
    const listed = await savedDesigns(db.data, ana, "effects", designFormat);
    expect(listed.ok && listed.designs.map((d) => d.code)).toEqual([canonical]);
  });

  it("never keeps anything of a picture of someone's own", async () => {
    const own = { ...initialDesign(), picture: { kind: "own" as const, id: "own-5eb63bbbe0" }, framing: { x: 0.3, y: -0.2, zoom: 3 } };
    const kept = await saveDesign(db.data, ana, { tool: "effects", name: "Mine", code: encodeEffects(own) }, designFormat);
    expect(kept.ok).toBe(true);
    const stored = JSON.stringify((await rows())[0]);
    expect(stored).not.toContain("5eb63bbbe0");
    // the same design on another picture of your own is the same design
    expect(await saveDesign(db.data, ana, { tool: "effects", name: "Mine", code: encodeEffects({ ...own, picture: { kind: "own", id: "own-other" }, framing: { x: 0, y: 0, zoom: 1 } }) }, designFormat)).toMatchObject({ ok: true, existing: true });
    expect(decodeEffects(kept.ok ? kept.design.code : "")?.picture).toEqual({ kind: "own" });
  });

  it("keeps a design's settings in the account and lists them newest first, only to their owner", async () => {
    expect(DEFAULT_PRESET.id).toBe(HOUSE_PRESETS[0].id);
    const first = await save(ana, { locks: [true, false, false, false].slice(0, presetDesign(HOUSE_PRESETS[0]).colours.length) });
    clock = new Date("2026-12-06T12:01:00Z");
    const second = await save(ana, { name: "  Second\u0000 one  ", code: codeOf(1) });
    await save(ben, {});
    expect(first).toMatchObject({ ok: true, existing: false, design: { name: "Folio", code: folio } });
    expect(second).toMatchObject({ ok: true, design: { name: "Second one", locks: null } });
    const listed = await savedDesigns(db.data, ana, "backgrounds", designFormat);
    expect(listed.ok && listed.designs.map((d) => d.name)).toEqual(["Second one", "Folio"]);
    expect(listed.ok && listed.designs[1].locks).toEqual(first.ok ? first.design.locks : null);
    // Settings only: a version, the code and the locks, nothing else.
    expect((await rows()).map((row) => Object.keys(row.settings as object).sort())).toEqual([["code", "locks", "v"], ["code", "v"], ["code", "v"]]);
  });

  it("gives back the design already kept when the same design is saved again", async () => {
    const first = await save(ana, {});
    const again = await save(ana, { name: "Folio 2" });
    expect(again).toMatchObject({ ok: true, existing: true, design: { id: first.ok ? first.design.id : "", name: "Folio" } });
    expect(await rows()).toHaveLength(1);
  });

  it("refuses hostile input without storing anything", async () => {
    const longest = "A".repeat(401);
    const hostile: Record<string, unknown>[] = [
      { tool: "effects" },
      { tool: "../backgrounds" },
      { code: "" },
      { code: longest },
      { code: `${folio}A` }, // a code is exactly as long as its design
      { code: folio.slice(0, -1) },
      { code: folio.replace(/^./, "!") },
      { code: 42 },
      { code: { toString: () => folio } },
      { name: "" },
      { name: " \u0007 \u202e " },
      { name: "x".repeat(61) },
      { name: ["Folio"] },
      { locks: [true] },
      { locks: [1, 0, 0, 0, 0, 0].slice(0, presetDesign(HOUSE_PRESETS[0]).colours.length) },
      { locks: "true" },
      { savedAt: "2026-12-07T00:00:00Z" }, // later than now
      { savedAt: "yesterday" },
      { savedAt: 1 },
    ];
    for (const input of hostile) expect(await save(ana, input), JSON.stringify(input)).toEqual({ ok: false, reason: "invalid" });
    for (const input of [null, "folio", [folio], 1]) expect(await saveDesign(db.data, ana, input, designFormat)).toEqual({ ok: false, reason: "invalid" });
    expect(await rows()).toEqual([]);
  });

  it("stores the code as the decoder writes it back", async () => {
    const saved = await save(ana, { code: folio });
    expect(saved.ok && saved.design.code).toBe(folio);
    expect((await rows())[0].settings).toEqual({ v: 1, code: folio });
  });

  it("stops at the account's cap, one save at a time, and still finds a design already kept", async () => {
    const capped = { ...ana, limits: limits(2) };
    expect((await save(capped, {})).ok).toBe(true);
    const [one, other] = await Promise.all([save(capped, { code: codeOf(1) }), save(capped, { code: codeOf(2) })]);
    expect([one, other].filter((r) => r.ok)).toHaveLength(1);
    expect([one, other].find((r) => !r.ok)).toEqual({ ok: false, reason: "full" });
    expect(await save(capped, { code: codeOf(3) })).toEqual({ ok: false, reason: "full" });
    expect(await save(capped, {})).toMatchObject({ ok: true, existing: true });
    // Another account, or another person's cap, isn't touched.
    expect((await save({ ...ben, limits: limits(2) }, { code: codeOf(3) })).ok).toBe(true);
  });

  it("renames only the owner's design, to a clean name", async () => {
    const saved = await save(ana, {});
    const id = saved.ok ? saved.design.id : "";
    expect(await renameSavedDesign(db.data, ben, { tool: "backgrounds", id, name: "Mine now" }, designFormat)).toEqual({ ok: false, reason: "missing" });
    expect(await renameSavedDesign(db.data, ana, { tool: "backgrounds", id, name: "\n" }, designFormat)).toEqual({ ok: false, reason: "invalid" });
    expect(await renameSavedDesign(db.data, ana, { tool: "backgrounds", id: "1; drop table tool_designs", name: "X" }, designFormat)).toEqual({ ok: false, reason: "missing" });
    expect(await renameSavedDesign(db.data, ana, { tool: "backgrounds", id, name: " Hero\tblue " }, designFormat)).toMatchObject({ ok: true, design: { id, name: "Hero blue" } });
    expect((await rows())[0].name).toBe("Hero blue");
  });

  it("deletes a design for good, and only the owner's", async () => {
    const saved = await save(ana, {});
    const id = saved.ok ? saved.design.id : "";
    expect(await deleteSavedDesign(db.data, ben, { tool: "backgrounds", id })).toEqual({ ok: true, removed: false });
    expect(await rows()).toHaveLength(1);
    expect(await deleteSavedDesign(db.data, ana, { tool: "backgrounds", id })).toEqual({ ok: true, removed: true });
    expect(await deleteSavedDesign(db.data, ana, { tool: "backgrounds", id })).toEqual({ ok: true, removed: false });
    expect(await deleteSavedDesign(db.data, ana, { tool: "backgrounds", id: "not-an-id" })).toEqual({ ok: true, removed: false });
    // Nothing else is kept: no row, no copy of its settings.
    expect((await db.sql("select count(*)::int as n from tool_designs")).rows).toEqual([{ n: 0 }]);
  });

  it("puts a design back where it was for Undo", async () => {
    const older = await save(ana, {});
    clock = new Date("2026-12-06T12:05:00Z");
    await save(ana, { name: "Newer", code: codeOf(1) });
    const removed = older.ok ? older.design : null;
    await deleteSavedDesign(db.data, ana, { tool: "backgrounds", id: removed?.id });
    const back = await save(ana, { name: removed?.name, code: removed?.code, savedAt: removed?.savedAt });
    expect(back).toMatchObject({ ok: true, design: { name: "Folio", savedAt: "2026-12-06T12:00:00.000Z" } });
    const listed = await savedDesigns(db.data, ana, "backgrounds", designFormat);
    expect(listed.ok && listed.designs.map((d) => d.name)).toEqual(["Newer", "Folio"]);
  });

  it("leaves out stored settings that no longer read as a design", async () => {
    await save(ana, {});
    await db.sql(`update tool_designs set settings = settings || '{"extra": 1}'::jsonb`);
    const listed = await savedDesigns(db.data, ana, "backgrounds", designFormat);
    expect(listed).toEqual({ ok: true, designs: [] });
  });

  it("doesn't count designs that no longer read toward the cap, nor as the design already kept", async () => {
    const capped = { ...ana, limits: limits(2) };
    await save(capped, {});
    await save(capped, { code: codeOf(1) });
    expect(await save(capped, { code: codeOf(2) })).toEqual({ ok: false, reason: "full" });
    // both kept designs stop reading: they aren't listed, so they can't be deleted, and they no longer fill the cap
    await db.sql(`update tool_designs set settings = settings || '{"extra": 1}'::jsonb`);
    expect(await save(capped, { code: codeOf(2) })).toMatchObject({ ok: true, existing: false });
    // the same design as an unreadable one is kept again, readable
    expect(await save(capped, {})).toMatchObject({ ok: true, existing: false, design: { code: folio } });
    expect(await save(capped, { code: codeOf(3) })).toEqual({ ok: false, reason: "full" });
    const listed = await savedDesigns(db.data, ana, "backgrounds", designFormat);
    expect(listed.ok && listed.designs.map((d) => d.code).sort()).toEqual([folio, codeOf(2)].sort());
  });

  it("removes every design of a deleted account", async () => {
    await save(ana, {});
    await save(ana, { code: codeOf(1) });
    await save(ben, {});
    expect(await deleteAccountDesigns(db.db, "user_ana")).toBe(2);
    expect((await rows()).map((row) => row.user_id)).toEqual(["user_ben"]);
  });

  it("is held to its rules by the database too", async () => {
    const insert = (values: string) => db.sql(`insert into tool_designs (user_id, tool, name, settings) values ${values}`);
    await expect(insert(`('user_ana', 'unknown', 'X', '{}')`)).rejects.toThrow(/tool_designs_tool_valid/);
    await expect(insert(`('user_ana', 'backgrounds', ' X', '{}')`)).rejects.toThrow(/tool_designs_name_valid/);
    await expect(insert(`('user_ana', 'backgrounds', '${"x".repeat(61)}', '{}')`)).rejects.toThrow(/tool_designs_name_valid/);
    await expect(insert(`('user_ana', 'backgrounds', 'X', '[]')`)).rejects.toThrow(/tool_designs_settings_object/);
    await expect(insert(`(' ', 'backgrounds', 'X', '{}')`)).rejects.toThrow(/tool_designs_user_not_blank/);
  });
});
