import { fileURLToPath } from "node:url";
import sharp from "sharp";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { bytesOf, cardPng, type Harness, openHarness } from "./testing/browser";
import { CARD, cardPixels } from "./testing/card";
import { difference, type Rgba, stored } from "./testing/compare";
import { SAFARI_CASES, SAFARI_SIZE } from "./testing/jobs";

// The engine through its real worker, in headless Chromium on SwiftShader: pictures in (and the ones it refuses),
// designs drawn, the scheduler's rules end to end, and a lost GPU context.

const W = 192, H = 128;
type LayerSpec = { effect: string; values?: Record<string, number | string>; blend?: string; opacity?: number; hidden?: boolean };
type Spec = { layers: LayerSpec[]; width?: number; height?: number; quality?: "draft" | "full"; pixels?: boolean; timed?: boolean };
type Ended = { status: string; width?: number; height?: number; skipped?: string[]; effects?: string[]; pixels?: string; message?: string; progress: number[] };

let harness: Harness;
beforeAll(async () => {
  harness = await openHarness();
  harness.serve("/mirrored.png", await sharp(await cardPng()).flop().png().toBuffer(), "image/png"); // a second picture
}, 120_000);
afterAll(() => harness?.close());

async function render(specs: Spec[], options: { cancel?: boolean } = {}): Promise<Ended[]> {
  const full = specs.map((s) => ({ width: W, height: H, ...s }));
  return (await harness.page.evaluate(([s, o]) => window.H.render(s as never, o), [full, options] as const)) as Ended[];
}
const pixelsOf = (e: Ended): Rgba => ({ width: e.width!, height: e.height!, data: bytesOf(e.pixels!) });
const picture = (source: { url: string } | { head: string; zeros?: number }) => harness.page.evaluate(([s]) => window.H.picture(s), [source] as const);

/** A PNG's first bytes: its signature and a header chunk giving its size (the checksum isn't checked before decoding). */
function pngHead(width: number, height: number): string {
  const b = Buffer.alloc(33);
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(b, 0);
  b.writeUInt32BE(13, 8);
  b.write("IHDR", 12, "ascii");
  b.writeUInt32BE(width, 16);
  b.writeUInt32BE(height, 20);
  b.set([8, 6, 0, 0, 0], 24);
  return b.toString("base64");
}

describe("the engine", () => {
  it("starts in its worker", async () => {
    const limits = await harness.page.evaluate(() => window.H.engine());
    expect(limits.maxSide).toBeGreaterThanOrEqual(4096);
  });

  it("refuses a file that isn't a picture, a broken one, one too large and one with too many pixels", async () => {
    expect(await picture({ head: Buffer.from("not a picture at all").toString("base64") })).toMatchObject({ ok: false, code: "unsupported" });
    expect(await picture({ head: pngHead(100, 100), zeros: 4000 })).toMatchObject({ ok: false, code: "broken" });
    expect(await picture({ head: pngHead(100, 100), zeros: 41 * 2 ** 20 })).toMatchObject({ ok: false, code: "file-too-large" });
    expect(await picture({ head: pngHead(20000, 20000) })).toMatchObject({ ok: false, code: "too-many-pixels" });
    expect(await picture({ url: "/missing.png" })).toMatchObject({ ok: false, code: "unloadable" });
  });

  it("answers a call that fails where nothing expected it, never leaving the page waiting", async () => {
    const logged = harness.errors.length;
    expect(await harness.page.evaluate(() => window.H.pictureWithoutFile())).toMatchObject({ ok: false, code: "unloadable" });
    await expect.poll(() => harness.errors.length).toBe(logged + 1); // the details go to the console, for us
    expect(harness.errors.splice(logged)[0]).toContain("couldn’t take a picture");
  });

  it("takes a picture", async () => {
    expect(await picture({ url: "/card.png" })).toEqual({ ok: true, width: 192, height: 128 });
  });

  it("draws a design at full size and as a draft at half, timing each effect", async () => {
    const [full, draft] = [...(await render([{ layers: [{ effect: "halftone" }], timed: true }])), ...(await render([{ layers: [{ effect: "halftone" }], quality: "draft" }]))];
    expect(full).toMatchObject({ status: "done", width: W, height: H, skipped: [], effects: ["halftone"] });
    expect(draft).toMatchObject({ status: "done", width: W / 2, height: H / 2 });
  });

  it("draws a single layer as its effect draws it, tone pass included", async () => {
    const [ended] = await render([{ layers: [{ effect: "dither" }], pixels: true }]);
    const alone = bytesOf(await harness.page.evaluate(() => window.H.effect({ id: "dither", width: 192, height: 128, post: true })));
    expect(difference(pixelsOf(ended), { width: W, height: H, data: alone }).mean).toBe(0);
  });

  it("puts Glass over Dither on the dithered picture", async () => {
    const [stack] = await render([{ layers: [{ effect: "dither", values: { detail: 50 } }, { effect: "reeded", values: { ribs: 12 } }], pixels: true }]);
    const [glass] = await render([{ layers: [{ effect: "reeded", values: { ribs: 12 } }], pixels: true }]);
    expect(stack.effects).toEqual(["dither", "reeded"]);
    const out = pixelsOf(stack);
    expect(difference(out, pixelsOf(glass)).mean).toBeGreaterThan(5);
    const diff = difference(out, await stored(fileURLToPath(new URL("./results/engine-stack.png", import.meta.url)), out));
    expect(diff.mean).toBeLessThan(1);
    expect(diff.off).toBeLessThan(0.005);
  });

  it("leaves out hidden layers, layers at no opacity and effects not built yet, and says which", async () => {
    const [plain] = await render([{ layers: [{ effect: "focus" }], pixels: true }]);
    const unbuilt = "no-such-effect"; // every effect is built now: an id with no module is left out the same way
    const [mixed] = await render([{ layers: [{ effect: "focus" }, { effect: unbuilt }, { effect: "halftone", hidden: true }, { effect: "dither", opacity: 0 }], pixels: true }]);
    expect(mixed).toMatchObject({ status: "done", skipped: [unbuilt], effects: [] }); // focus came from the cache
    expect(difference(pixelsOf(mixed), pixelsOf(plain)).mean).toBe(0);
  });

  it("says why a render failed, in words for the person, with the picture as it is to show in its place", async () => {
    type Failed = { status: string; message?: string; still?: { width: number; height: number; pixels: string }; logged: string[] };
    const failing = (error: "words" | "bug") => harness.page.evaluate(([e, s]) => window.H.failing(s as never, e), [error, { layers: [{ effect: "halftone" }], width: W, height: H }] as const) as Promise<Failed>;
    const [plain] = await render([{ layers: [], pixels: true }]); // no layers: the picture as it is
    const words = await failing("words");
    expect(words).toMatchObject({ status: "failed", message: "This device can’t draw that.", logged: [] });
    expect(difference({ width: words.still!.width, height: words.still!.height, data: bytesOf(words.still!.pixels) }, pixelsOf(plain)).mean).toBe(0);
    const bug = await failing("bug");
    expect(bug).toMatchObject({ status: "failed", message: expect.stringContaining("Something went wrong"), still: { width: W, height: H } });
    expect(bug.logged.join("\n")).toContain("a bug of ours"); // the details, for us
  });

  it("drops a full render when a newer one comes in", async () => {
    const ended = await render([{ layers: [{ effect: "paint" }] }, { layers: [{ effect: "paint", values: { brush: 0.2 } }] }]);
    expect(ended.map((e) => e.status)).toEqual(["superseded", "done"]);
  });

  it("finishes a draft, then draws only the newest of the requests that came in meanwhile", async () => {
    const draft = (brush: number): Spec => ({ layers: [{ effect: "paint", values: { brush } }], quality: "draft" });
    const ended = await render([draft(0.3), draft(0.4), draft(0.6)]);
    expect(ended.map((e) => e.status)).toEqual(["done", "superseded", "done"]);
  });

  it("stops a slow render when cancelled, reporting its progress until then", async () => {
    const slow: Spec = { layers: [{ effect: "paint", values: { brush: 0.9 } }, { effect: "reeded", blend: "multiply" }, { effect: "focus", values: { amount: 0.9 } }], width: 1200, height: 800 };
    const [cancelled] = await render([slow], { cancel: true });
    expect(cancelled.status).toBe("cancelled");
    const [done] = await render([slow]);
    expect(done.status).toBe("done");
    expect(done.progress.length).toBeGreaterThan(0);
    expect(done.progress.every((v, i, all) => v > 0 && v <= 1 && (i === 0 || v >= all[i - 1]))).toBe(true);
  });

  // Chrome runs a picture's decode only after the render in progress yields for good, so this can't catch the swap
  // mid-render here: it checks the handoff, that neither waits on the other for ever and the render keeps its picture.
  it("finishes a render on its picture when a new one comes in meanwhile, then takes the new one", async () => {
    const slow: Spec = { layers: [{ effect: "paint", values: { brush: 0.9 } }, { effect: "reeded", blend: "multiply" }, { effect: "focus", values: { amount: 0.9 } }], width: 1200, height: 800, pixels: true };
    const quick: Spec = { layers: [{ effect: "dither" }], pixels: true };
    const { ended, changed } = await harness.page.evaluate(([s]) => window.H.renderWhilePicture(s as never, "/mirrored.png"), [slow] as const);
    expect(changed).toMatchObject({ ok: true });
    expect(ended).toMatchObject({ status: "done" });
    const [mirrored] = await render([quick]);
    await picture({ url: "/card.png" });
    const [card, cardQuick] = [...(await render([slow])), ...(await render([quick]))];
    expect(difference(pixelsOf(ended as Ended), pixelsOf(card)).mean).toBe(0);
    expect(difference(pixelsOf(mirrored), pixelsOf(cardQuick)).mean).toBeGreaterThan(5);
  }, 20_000);

  it("draws each new picture afresh, though it has the same size as the one before", async () => {
    const dither: Spec = { layers: [{ effect: "dither" }], pixels: true };
    const [card] = await render([dither]);
    await picture({ url: "/mirrored.png" });
    const [mirrored] = await render([dither]);
    await picture({ url: "/card.png" }); // also the picture the tests after this one draw on
    const [again] = await render([dither]);
    expect(difference(pixelsOf(mirrored), pixelsOf(card)).mean).toBeGreaterThan(5);
    expect(difference(pixelsOf(again), pixelsOf(card)).mean).toBe(0);
  });

  it("survives a lost GPU context: it says so while it's gone and draws the same picture once it's back", async () => {
    const [before] = await render([{ layers: [{ effect: "halftone" }, { effect: "focus", blend: "screen", opacity: 0.5 }], pixels: true }]);
    await harness.page.evaluate(() => window.H.loseContext(300));
    const [during] = await render([{ layers: [{ effect: "halftone" }] }]);
    expect(during).toMatchObject({ status: "failed", message: expect.stringContaining("reset") });
    await harness.page.waitForFunction(() => window.H.contextEvents().length >= 2, null, { timeout: 10_000 });
    expect(await harness.page.evaluate(() => window.H.contextEvents())).toEqual([true, false]);
    const [after] = await render([{ layers: [{ effect: "halftone" }, { effect: "focus", blend: "screen", opacity: 0.5 }], pixels: true }]);
    expect(after.status).toBe("done");
    expect(difference(pixelsOf(after), pixelsOf(before)).mean).toBe(0);
  });

  it("stops a render whose context was lost and came back while it waited, and keeps nothing it drew on the old one", async () => {
    const spec = { layers: [{ effect: "halftone" }, { effect: "focus", blend: "screen" as const, opacity: 0.5 }], width: W, height: H };
    const r = await harness.page.evaluate(([s]) => window.H.lostMidRender(s), [spec] as const);
    expect(r.ended).toMatchObject({ status: "failed", message: expect.stringContaining("reset") });
    expect(r.context).toEqual([true, false]);
    expect(r.before).toHaveLength(W * H * 4 * (4 / 3));
    expect(r.after).toBe(r.before);
  });

  it("lets its canvas's buffer go after a frame past the spare budget, though the context is lost as it shows it", async () => {
    const after = (side: number, lose: boolean) => harness.page.evaluate(([s, l]) => window.H.canvasAfter(s, l), [side, lose] as const);
    expect(await after(300, false)).toEqual({ status: "done", width: 300, height: 300 }); // kept for the next frame
    expect(await after(3000, false)).toEqual({ status: "done", width: 1, height: 1 }); // 36 MB, past a phone's 32 MiB
    expect(await after(3000, true)).toEqual({ status: "failed", width: 1, height: 1 });
  });

  // The Safari check (scripts/safari-check) draws these same designs in Safari and compares them with these results.
  it("keeps Chromium's results for the Safari check", async () => {
    const safari = (name: string) => fileURLToPath(new URL(`./results/safari/${name}.png`, import.meta.url));
    const card = { ...CARD, data: cardPixels() };
    expect(difference(card, await stored(safari("card"), card)).mean).toBe(0);
    for (const c of SAFARI_CASES) {
      const [ended] = await render([{ layers: c.layers, ...SAFARI_SIZE, pixels: true }]);
      expect(ended.status, c.name).toBe("done");
      const out = pixelsOf(ended);
      expect(difference(out, await stored(safari(c.name), out)).mean, c.name).toBeLessThan(1);
    }
  });

  it("reported no errors", () => {
    expect(harness.errors).toEqual([]);
  });
});
