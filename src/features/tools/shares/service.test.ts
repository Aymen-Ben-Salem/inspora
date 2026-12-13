import sharp from "sharp";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { encodeDesign } from "../backgrounds/code/link";
import type { Works } from "../credits/works";
import { HOUSE_PRESETS, WORK_PRESETS, presetDesign } from "../backgrounds/presets";
import type { ToolsLimits } from "../access";
import type { DesignFormat, DesignFormats } from "../designs/format";
import { designFormat } from "../formats";
import { decodeDesign as decodeEffects, encodeDesign as encodeEffects } from "../effects/code/link";
import { initialDesign as initialEffectsDesign, newText, presetLayer } from "../effects/design";
import { WORK_PRESETS as EFFECTS_WORK_PRESETS, presetName } from "../effects/presets";
import { createToolsTestDatabase } from "../test-database";
import { SHARE_ID } from "./ids";
import { sharePreviewJpeg } from "./image";
import { forgetShareCreator, sharesBy, takeDownShare } from "./repository";
import { lookUpShare } from "./open";
import { type ShareAccount, type ShareDeps, createShare } from "./service";

// the preview's encoder, as it is, watched: a refused account's picture is never decoded
vi.mock("./image", async (original) => {
  const image = await original<typeof import("./image")>();
  return { ...image, sharePreviewJpeg: vi.fn(image.sharePreviewJpeg) };
});

let db: Awaited<ReturnType<typeof createToolsTestDatabase>>;
let clock = new Date("2026-12-06T12:00:00Z");
let picture: Buffer;
beforeAll(async () => {
  db = await createToolsTestDatabase(() => clock);
  picture = await jpeg();
}, 60_000);
afterAll(async () => db?.close());

const work = WORK_PRESETS[0];
const works: Works = {
  [work.post]: { post: work.post, title: "Shader Dial", creator: { name: "Raul", username: "raul_d" }, avatar: null, media: null },
};
const stored = new Map<string, Buffer>();
const deps: ShareDeps = {
  data: undefined as never,
  formats: designFormat,
  works: vi.fn(async (posts: string[]) => Object.fromEntries(posts.flatMap((post) => (works[post] ? [[post, works[post]]] : [])))),
  storePreview: vi.fn(async (key: string, bytes: Uint8Array) => void stored.set(key, Buffer.from(bytes))),
  removePreview: vi.fn(async (key: string) => void stored.delete(key)),
};
beforeEach(async () => {
  clock = new Date("2026-12-06T12:00:00Z");
  deps.data = db.data;
  stored.clear();
  vi.clearAllMocks();
  await db.reset();
});

const limits = (perHour = 30, perDay = 200): ToolsLimits => ({ savedDesigns: 500, shareLinks: { perHour, perDay } });
const ana: ShareAccount = { userId: "user_ana", limits: limits() };
const ben: ShareAccount = { userId: "user_ben", limits: limits() };

const house = (index: number) => encodeDesign({ ...presetDesign(HOUSE_PRESETS[index]), frame: "fill", origin: { preset: HOUSE_PRESETS[index].id, palette: null } });
const fromWork = encodeDesign({ ...presetDesign(work), frame: "fill", origin: { preset: work.id, palette: null } });

function jpeg({ width = 1200, height = 630, quality = 85 } = {}) {
  return sharp({ create: { width, height, channels: 3, background: { r: 40, g: 90, b: 170 } } }).jpeg({ quality }).toBuffer();
}
function form(fields: Record<string, string | Blob | (string | Blob)[]>) {
  const data = new FormData();
  for (const [key, value] of Object.entries(fields)) for (const one of [value].flat()) data.append(key, one);
  return data;
}
const blob = (bytes: Uint8Array) => new Blob([new Uint8Array(bytes)], { type: "image/jpeg" });
const share = (account: ShareAccount, fields: Record<string, string | Blob | (string | Blob)[]> = {}) =>
  createShare(deps, account, form({ tool: "backgrounds", code: house(0), image: blob(picture), ...fields }));
const rows = async () => (await db.sql("select id, title, settings, preview_key, created_by, taken_down_at from tool_shares order by created_at")).rows as Record<string, unknown>[];

describe("short links", () => {
  it("makes one link per design and picture, with a title the tool writes from the catalog", async () => {
    const made = await share(ana, { code: fromWork });
    expect(made.ok).toBe(true);
    const id = made.ok ? made.id : "";
    expect(id).toMatch(SHARE_ID);
    expect(made).toEqual({ ok: true, id, path: `/tools/backgrounds/s/${id}` });
    expect(deps.works).toHaveBeenCalledWith([work.post]);
    const [row] = await rows();
    expect(row).toMatchObject({ id, settings: { v: 1, code: fromWork }, preview_key: `tools/backgrounds/shares/${id}.jpg`, created_by: "user_ana" });
    expect(row.title).toMatch(/ · After Shader Dial by @raul_d$/);
    // The picture stored is the server's own JPEG of the same size.
    const preview = await sharp(stored.get(`tools/backgrounds/shares/${id}.jpg`)!).metadata();
    expect([preview.format, preview.width, preview.height]).toEqual(["jpeg", 1200, 630]);

    // The same again is the same link: nothing new is stored or counted.
    expect(await share(ben, { code: fromWork })).toEqual(made);
    expect(deps.storePreview).toHaveBeenCalledOnce();
    expect(await rows()).toHaveLength(1);
  });

  it("credits only works that are public now", async () => {
    const hidden = await createShare({ ...deps, works: async () => ({}) }, ana, form({ tool: "backgrounds", code: fromWork, image: blob(picture) }));
    expect(hidden.ok).toBe(true);
    expect((await rows())[0].title).not.toMatch(/Shader Dial|raul/);
  });

  it("refuses a title, or anything else, from the sender", async () => {
    const forged: Record<string, string | Blob | (string | Blob)[]>[] = [
      { title: "Free money at evil.example" },
      { name: "My design" },
      { code: [house(0), house(1)] },
      { image: [blob(picture), blob(picture)] },
      { tool: ["backgrounds", "backgrounds"] },
    ];
    for (const fields of forged) expect(await share(ana, fields), Object.keys(fields).join()).toEqual({ ok: false, reason: "invalid" });
    const missing = new FormData();
    missing.append("tool", "backgrounds");
    missing.append("code", house(0));
    expect(await createShare(deps, ana, missing)).toEqual({ ok: false, reason: "invalid" });
    for (const input of [null, { tool: "backgrounds", code: house(0), image: picture }, "tool=backgrounds"]) expect(await createShare(deps, ana, input)).toEqual({ ok: false, reason: "invalid" });
    expect(await rows()).toEqual([]);
    expect(deps.storePreview).not.toHaveBeenCalled();
  });

  it("refuses hostile codes", async () => {
    const code = house(0);
    const hostile = ["", "A".repeat(401), `${code}A`, code.slice(0, -1), code.replace(/^./, "!"), "__proto__", `${code.slice(0, 20)}é${code.slice(21)}`, "<script>alert(1)</script>"];
    for (const bad of hostile) expect(await share(ana, { code: bad }), bad).toEqual({ ok: false, reason: "invalid" });
    expect(await share(ana, { tool: "effects" })).toEqual({ ok: false, reason: "invalid" });
    expect(await share(ana, { image: "not a file" })).toEqual({ ok: false, reason: "invalid" });
    expect(await rows()).toEqual([]);
  });

  it("takes only a real 1200×630 JPEG up to 300 KB, and stores nothing of the upload but its pixels", async () => {
    const png = await sharp({ create: { width: 1200, height: 630, channels: 3, background: "#123456" } }).png().toBuffer();
    const noise = await sharp(Buffer.from(Array.from({ length: 1200 * 630 * 3 }, () => Math.floor(Math.random() * 256))), { raw: { width: 1200, height: 630, channels: 3 } }).jpeg({ quality: 100 }).toBuffer();
    expect(noise.length).toBeGreaterThan(300 * 1024);
    const refused = [png, await jpeg({ width: 1200, height: 629 }), await jpeg({ width: 630, height: 1200 }), noise, picture.subarray(0, Math.floor(picture.length * 0.6)), Buffer.concat([Buffer.from([0xff, 0xd8, 0xff]), Buffer.alloc(2000, 7)]), Buffer.alloc(0)];
    for (const bytes of refused) expect(await share(ana, { image: blob(bytes) })).toEqual({ ok: false, reason: "invalid" });
    expect(deps.storePreview).not.toHaveBeenCalled();

    const tagged = await sharp(picture).withExif({ IFD0: { ImageDescription: "secret-exif-words" } }).jpeg().toBuffer();
    const smuggled = Buffer.concat([tagged, Buffer.from("<script>secret-trailer</script>")]);
    const made = await share(ana, { image: blob(smuggled) });
    expect(made.ok).toBe(true);
    const kept = [...stored.values()][0].toString("latin1");
    expect(kept).not.toContain("secret-exif-words");
    expect(kept).not.toContain("secret-trailer");
  });

  it("holds each account to its limits for new links, one link at a time", async () => {
    const twoAnHour = { ...ana, limits: limits(2, 3) };
    expect((await share(twoAnHour, { code: house(0) })).ok).toBe(true);
    expect((await share(twoAnHour, { code: house(1) })).ok).toBe(true);
    expect(await share(twoAnHour, { code: house(2) })).toEqual({ ok: false, reason: "limited" });
    expect(deps.storePreview).toHaveBeenCalledTimes(2);
    // the refused link's picture wasn't even decoded
    expect(sharePreviewJpeg).toHaveBeenCalledTimes(2);
    // Others aren't held back by it.
    expect((await share(ben, { code: house(2) })).ok).toBe(true);
    clock = new Date("2026-12-06T13:00:01Z");
    expect((await share(twoAnHour, { code: house(3) })).ok).toBe(true);
    expect(await share(twoAnHour, { code: house(4) })).toEqual({ ok: false, reason: "limited" }); // three today
    clock = new Date("2026-12-07T12:00:01Z");
    expect((await share(twoAnHour, { code: house(4) })).ok).toBe(true);

    await db.reset();
    const one = { ...ana, limits: limits(1, 1) };
    const both = await Promise.all([share(one, { code: house(0) }), share(one, { code: house(1) })]);
    expect(both.filter((r) => r.ok)).toHaveLength(1);
    expect(both.find((r) => !r.ok)).toEqual({ ok: false, reason: "limited" });
    expect(await rows()).toHaveLength(1);
  });

  it("takes a link down for good: a tombstone keeps the same design from coming back", async () => {
    const made = await share(ana);
    const id = made.ok ? made.id : "";
    expect(await takeDownShare(db.db, id, clock)).toEqual({ previewKey: `tools/backgrounds/shares/${id}.jpg` });
    expect(await takeDownShare(db.db, id, clock)).toBeNull();
    expect(await rows()).toEqual([{ id, title: null, settings: null, preview_key: null, created_by: "user_ana", taken_down_at: clock }]);
    vi.mocked(deps.storePreview).mockClear();
    expect(await share(ben)).toEqual({ ok: false, reason: "taken-down" });
    expect(deps.storePreview).not.toHaveBeenCalled();
    expect(await lookUpShare(db.data, "backgrounds", id, designFormat)).toEqual({ kind: "missing" });
  });

  it("opens a live link by its id, and nothing else", async () => {
    const made = await share(ana, { code: fromWork });
    const id = made.ok ? made.id : "";
    const live = await lookUpShare(db.data, "backgrounds", id, designFormat);
    expect(live).toMatchObject({ kind: "live", share: { id, tool: "backgrounds", code: fromWork, previewKey: `tools/backgrounds/shares/${id}.jpg` } });
    expect(await lookUpShare(db.data, "backgrounds", "abcdefghijklmnop", designFormat)).toEqual({ kind: "missing" });
    expect(await lookUpShare(db.data, "backgrounds", "old-style-id-9", designFormat)).toEqual({ kind: "missing" });
    for (const segment of [id.toUpperCase(), "", "a".repeat(65), "a_b", "a.b", "%2e%2e", "ab cd"]) expect(await lookUpShare(db.data, "backgrounds", segment, designFormat), segment).toEqual({ kind: "not-found" });
    const broken = { ...db.data, read: async () => Promise.reject(new Error("database down")) };
    await expect(lookUpShare(broken, "backgrounds", id, designFormat)).rejects.toThrow("database down");
    // A tool with no short links has no /s/ addresses: the site's 404, and the database isn't asked.
    expect(await lookUpShare(broken, "effects", id, () => null)).toEqual({ kind: "not-found" });
    // Image Effects has them: a link of another tool's isn't one of its own
    expect(await lookUpShare(db.data, "effects", id, designFormat)).toEqual({ kind: "missing" });
  });

  it("keeps a deleted account's links working without saying who made them", async () => {
    const made = await share(ana);
    expect(await sharesBy(db.db, "user_ana")).toEqual([made.ok ? made.id : ""]);
    expect(await forgetShareCreator(db.db, "user_ana")).toBe(1);
    expect((await rows())[0]).toMatchObject({ created_by: null, taken_down_at: null });
    expect((await lookUpShare(db.data, "backgrounds", made.ok ? made.id : "", designFormat)).kind).toBe("live");
  });

  it("makes and opens links for any tool with a format of its own, which reads its codes and writes its titles", async () => {
    // A stand-in tool: a code is a word and its colours ("glass-ffffff"); it credits the Shader Dial preset's work.
    let title = (known: Works) => `Glass · ${known[work.post] ? "After Shader Dial" : "on its own"}`;
    const glass: DesignFormat = {
      maxCodeLength: 32,
      read: (code) => (/^[a-z]+(-[0-9a-f]{6})*$/.test(code) ? { code, colours: code.split("-").length - 1, credited: [work.post], title: (known) => title(known) } : null),
    };
    const formats: DesignFormats = (tool) => (tool === "effects" ? glass : designFormat(tool));
    const make = (code: string) => createShare({ ...deps, formats }, ana, form({ tool: "effects", code, image: blob(picture) }));
    const made = await make("glass-ffffff");
    const id = made.ok ? made.id : "";
    expect(made).toEqual({ ok: true, id, path: `/tools/effects/s/${id}` });
    expect(deps.works).toHaveBeenCalledWith([work.post]);
    expect((await rows())[0]).toMatchObject({ id, title: "Glass · After Shader Dial", settings: { v: 1, code: "glass-ffffff" }, preview_key: `tools/effects/shares/${id}.jpg` });
    expect(await lookUpShare(db.data, "effects", id, formats)).toMatchObject({ kind: "live", share: { id, tool: "effects", code: "glass-ffffff" } });
    expect(await lookUpShare(db.data, "backgrounds", id, formats)).toEqual({ kind: "missing" });
    // What its format doesn't read, or longer than its codes go, is refused.
    expect(await make("Glass!")).toEqual({ ok: false, reason: "invalid" });
    expect(await make(`glass${"-ffffff".repeat(5)}`)).toEqual({ ok: false, reason: "invalid" });
    // A title is cut to what a link keeps, with an ellipsis.
    title = () => `${"Glass ".repeat(60)}· After Shader Dial`;
    const long = await make("glass-000000");
    const kept = (await rows()).find((row) => row.id === (long.ok ? long.id : ""))?.title as string;
    expect([...kept]).toHaveLength(300);
    expect(kept).toMatch(/Glass…$/);
  });

  it("makes Image Effects links whose title is the tool's words, never a text block's, and nothing of your own picture", async () => {
    const preset = EFFECTS_WORK_PRESETS[0];
    const effectsWorks: Works = { [preset.post]: { post: preset.post, title: "Data Cards", creator: { name: "Studio", username: "studio" }, avatar: null, media: null } };
    const base = initialEffectsDesign();
    const design = {
      ...base,
      picture: { kind: "own" as const, id: "own-5eb63bbbe0" },
      layers: [presetLayer(preset, "l0")],
      texts: [{ ...newText(base), id: "t0", text: "<script>alert('hi')</script> Free money" }],
    };
    const code = encodeEffects(design);
    const made = await createShare({ ...deps, works: async () => effectsWorks }, ana, form({ tool: "effects", code, image: blob(picture) }));
    expect(made.ok).toBe(true);
    const id = made.ok ? made.id : "";
    const [row] = await rows();
    expect(row.title).toBe(`${presetName(preset.post)} · After Data Cards by @studio`);
    expect(JSON.stringify(row)).not.toMatch(/5eb63bbbe0|Free money/);
    const opened = await lookUpShare(db.data, "effects", id, designFormat);
    expect(opened.kind === "live" && decodeEffects(opened.share.code)).toMatchObject({ picture: { kind: "own" }, texts: [{ text: design.texts[0].text }] });
    // a code the decoder refuses is refused here too
    for (const bad of [code.slice(0, -1), `${code}A`, house(0)]) expect(await createShare(deps, ana, form({ tool: "effects", code: bad, image: blob(picture) }))).toEqual({ ok: false, reason: "invalid" });
  });

  it("is held to its rules by the database too", async () => {
    const insert = (values: string) => db.sql(`insert into tool_shares (id, tool, settings, title, preview_key, taken_down_at) values ${values}`);
    await expect(insert(`('ABCDEFGHIJKLMNOP', 'backgrounds', '{}', 'T', 'k', null)`)).rejects.toThrow(/tool_shares_id_valid/);
    await expect(insert(`('abcdefghijklmnop', 'backgrounds', '{}', null, 'k', null)`)).rejects.toThrow(/tool_shares_live_or_tombstone/);
    await expect(insert(`('abcdefghijklmnop', 'backgrounds', '{}', 'T', 'k', now())`)).rejects.toThrow(/tool_shares_live_or_tombstone/);
    await expect(insert(`('abcdefghijklmnop', 'backgrounds', '{}', '', 'k', null)`)).rejects.toThrow(/tool_shares_title_valid/);
  });
});
