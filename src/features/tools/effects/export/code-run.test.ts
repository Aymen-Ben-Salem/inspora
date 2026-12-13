import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import type { Page } from "playwright-core";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
// @ts-expect-error: a plain .mjs script, without types
import { buildEffectsModules } from "../../../../../scripts/build-effects-modules.mjs";
import { CENTRED, type Design, type Framing } from "../design";
import { bytesOf, cardPng, type Harness, openHarness } from "../engine/testing/browser";
import { CARD } from "../engine/testing/card";
import { difference, type Rgba } from "../engine/testing/compare";
import { jobOf, type JobSpec } from "../engine/testing/jobs";
import { type CodeFiles, fontNeeds, htmlCode, reactCode } from "./code";
import type { ModuleManifest } from "./link";

// The Code export's page run in headless Chromium on SwiftShader with the network off, beside the engine's own render
// of the same design on the same picture (the worker the editor draws with): each design comes out the same, and the
// page asks for nothing. The React component is the same script and design in another wrapper: it renders on a page
// of its own here, through a tiny stand-in for React.

const fonts = (name: string) => readFile(fileURLToPath(new URL(`../../../../../public/tools/effects/fonts/${name}`, import.meta.url)));
const dataUrl = (bytes: Buffer, type: string) => `data:${type};base64,${bytes.toString("base64")}`;

let harness: Harness, modules: ModuleManifest, files: CodeFiles, picture: string;
beforeAll(async () => {
  [harness, modules] = await Promise.all([openHarness(), buildEffectsModules() as Promise<ModuleManifest>]);
  const [m400, m500, licence, card] = await Promise.all([fonts("dm-mono-400.woff2"), fonts("dm-mono-500.woff2"), fonts("OFL.txt"), cardPng()]);
  harness.serve("/media/tools/effects/text-fonts/v1/dmmono/dmmono-400.woff2", m400, "font/woff2");
  expect(await harness.page.evaluate(() => window.H.picture({ url: "/card.png" }))).toMatchObject({ ok: true });
  const mono400 = dataUrl(m400, "font/woff2");
  files = {
    modules,
    mono: { 400: mono400, 500: dataUrl(m500, "font/woff2"), licence: licence.toString("utf8") },
    // the tests' text is in the text fonts' DM Mono, the same file
    text: fontNeeds({ frame: null, framing: CENTRED, layers: [], texts: [{ ...jobOf({ layers: [], width: 1, height: 1, texts: [{}] }).texts![0] }] }).map((need) => ({ need, url: mono400, licence: licence.toString("utf8") })),
    apache: await readFile(fileURLToPath(new URL("../../../../../public/tools/effects/licences/apache-2.0.txt", import.meta.url)), "utf8"),
  };
  picture = dataUrl(card, "image/png");
}, 120_000);
afterAll(() => harness?.close());

/** The design a test job draws, as the editor keeps it. */
const designOf = (spec: JobSpec, frame: Design["frame"] = "original"): Design => {
  const job = jobOf(spec);
  return { picture: { kind: "library", id: "card" }, frame, framing: job.framing, layers: job.layers, texts: job.texts ?? [] };
};

/** The engine's render, through its worker. */
async function engineRender(spec: JobSpec): Promise<Rgba> {
  const [ended] = (await harness.page.evaluate(([s]) => window.H.render([{ ...s, pixels: true }] as never), [spec] as const)) as unknown as { status: string; width: number; height: number; pixels: string }[];
  expect(ended.status).toBe("done");
  return { width: ended.width, height: ended.height, data: bytesOf(ended.pixels) };
}

/** A page with the network off that records every request it makes; its first request is its own (the harness's address). */
async function offlinePage(): Promise<{ page: Page; asked: string[]; errors: string[]; close(): Promise<void> }> {
  const context = await harness.page.context().browser()!.newContext();
  const page = await context.newPage();
  const asked: string[] = [], errors: string[] = [];
  page.on("request", (request) => asked.push(request.url()));
  page.on("pageerror", (error) => errors.push(String(error)));
  // the software GPU's own notices ("GPU stall due to ReadPixels") aren't the page's
  page.on("console", (message) => (message.type() === "error" || message.type() === "warning") && !message.text().includes("GL Driver Message") && errors.push(message.text()));
  await context.setOffline(true);
  return { page, asked, errors, close: () => context.close() };
}

/** The image's pixels once the script has drawn on it. */
async function drawnImage(page: Page): Promise<Rgba> {
  await page.waitForFunction(() => document.querySelector("img")?.src.startsWith("blob:") && document.querySelector("img")!.complete, null, { timeout: 60_000 });
  const read = await page.evaluate(async () => {
    const image = document.querySelector("img")!;
    const bitmap = await createImageBitmap(image);
    const canvas = new OffscreenCanvas(bitmap.width, bitmap.height), context = canvas.getContext("2d")!;
    context.drawImage(bitmap, 0, 0);
    const data = context.getImageData(0, 0, bitmap.width, bitmap.height).data;
    let s = "";
    for (let i = 0; i < data.length; i += 0x8000) s += String.fromCharCode(...data.subarray(i, i + 0x8000));
    return { width: bitmap.width, height: bitmap.height, pixels: btoa(s) };
  });
  return { width: read.width, height: read.height, data: bytesOf(read.pixels) };
}

/** Requests that left the page: anything but its own data: and blob: addresses. */
const outgoing = (asked: readonly string[]) => asked.filter((url) => !/^(data|blob|about):/.test(url));

/** A painted mask: the left half painted in. */
const HALF = Array.from({ length: 64 }, () => "f".repeat(32) + "0".repeat(32)).join("");

const CASES: { name: string; spec: Omit<JobSpec, "width" | "height">; frame?: Design["frame"]; framing?: Framing }[] = [
  { name: "one effect", spec: { layers: [{ effect: "halftone", values: { detail: 40 } }] } },
  {
    name: "four layers with blends, masks and a layer that works on those under it",
    spec: {
      layers: [
        { effect: "dither", values: { detail: 50 } },
        { effect: "glitch", blend: "multiply", opacity: 0.8, mask: { kind: "fade" } },
        { effect: "reeded" },
        { effect: "riso", mask: { kind: "paint", paint: HALF, invert: true } },
      ],
    },
  },
  { name: "text over, in and inside", spec: { layers: [{ effect: "halftone", values: { detail: 40 } }], texts: [{ text: "IN", placement: "in", y: 0.3 }, { text: "OUT", placement: "inside", y: 0.7, size: 0.35 }, { text: "TOP", placement: "over", y: 0.5, size: 0.2, shadow: { on: true, colour: "#000000", opacity: 0.6, blur: 0.1, x: 0.05, y: 0.05 } }] } },
  // the rest of a text's look: capitals, a glow, an outline, and a background the shadow falls from, one per line
  { name: "text with its whole look", spec: { layers: [{ effect: "duotone" }], texts: [{ text: "glow\nline", placement: "over", y: 0.3, size: 0.2, upper: true, glow: { on: true, size: 0.5, strength: 0.9, colour: "#ffcc00" }, outline: { on: true, width: 0.06, colour: "#0033ff" } }, { text: "boxed\ntwo", placement: "in", y: 0.72, size: 0.16, background: { on: true, padding: 0.4, radius: 0.3, colour: "#ff0066", opacity: 0.8 }, shadow: { on: true, colour: "#000000", opacity: 0.7, blur: 0.1, x: 0.04, y: 0.06 } }] } },
  { name: "Heat glow", spec: { layers: [{ effect: "heatglow" }] } },
  { name: "Fuse beads", spec: { layers: [{ effect: "perler" }] } },
  { name: "an effect that sets type (Receipt)", spec: { layers: [{ effect: "receipt" }] } },
  { name: "a 1:1 frame, zoomed and moved", spec: { layers: [{ effect: "pixel" }] }, frame: "1:1", framing: { x: 0.1, y: -0.05, zoom: 1.5 } },
];

describe("the HTML export, run with the network off", () => {
  for (const c of CASES) {
    it(`draws what the tool draws: ${c.name}`, async () => {
      const square = c.frame === "1:1";
      const spec: JobSpec = { ...c.spec, framing: c.framing, width: square ? CARD.height : CARD.width, height: CARD.height };
      const expected = await engineRender(spec);
      const html = htmlCode({ design: designOf(spec, c.frame), credits: [], picture }, files);
      const run = await offlinePage();
      try {
        await run.page.setContent(html);
        const actual = await drawnImage(run.page);
        expect([actual.width, actual.height]).toEqual([expected.width, expected.height]);
        const diff = difference(actual, expected);
        expect(diff.off, `${c.name}: ${JSON.stringify(diff)}`).toBe(0);
        expect(outgoing(run.asked)).toEqual([]);
        expect(run.errors).toEqual([]);
      } finally {
        await run.close();
      }
    }, 120_000);
  }

  it("leaves a picture it can't read as it is, and says why", async () => {
    const html = htmlCode({ design: designOf({ layers: [{ effect: "halftone" }], width: 1, height: 1 }), credits: [], picture: null }, files);
    const run = await offlinePage();
    try {
      await run.page.setContent(html);
      await run.page.waitForFunction(() => document.querySelector("img")?.complete);
      await expect.poll(() => run.errors.some((e) => e.includes("Inspora Image Effects couldn’t draw on this image")), { timeout: 30_000 }).toBe(true);
      expect(await run.page.evaluate(() => document.querySelector("img")!.getAttribute("src"))).toBe("your-picture.jpg");
    } finally {
      await run.close();
    }
  }, 60_000);
});

describe("the React export", () => {
  it("draws the design on its <img> with the same script", async () => {
    const spec: JobSpec = { layers: [{ effect: "halftone", values: { detail: 40 } }, { effect: "glitch", blend: "screen" }], width: CARD.width, height: CARD.height };
    const expected = await engineRender(spec);
    const source = reactCode({ design: designOf(spec), credits: [], picture: null }, files);
    // the component's body, turned into a page by a stand-in for React: one render, its effect, then the drawn src
    const page = source
      .replace(/^import .*$/m, "")
      .replace(/^\/\/ @ts-nocheck\n"use client";/, "")
      .replace(": ImgHTMLAttributes<HTMLImageElement> & { src: string }", "")
      .replace("export default function", "function");
    const run = await offlinePage();
    try {
      await run.page.setContent(`<!doctype html><img id="picture"><script>
        const hooks = { ref: null, state: null, effect: null };
        const useRef = () => (hooks.ref ??= { current: document.getElementById("picture") });
        const useState = (start) => [hooks.state ?? start, (value) => { hooks.state = value; paint(); }];
        const useEffect = (effect) => { hooks.effect ??= effect; };
        const React = { createElement: (type, props) => props };
        ${page.replace(/return <img ref=\{image\} src=\{([^}]+)\} alt=\{alt\} \{\.\.\.props\} \/>;/, "return { src: $1 };")}
        function paint() { document.getElementById("picture").src = InsporaEffect({ src: ${JSON.stringify(picture)} }).src; }
        paint();
        hooks.effect();
      </script>`);
      const actual = await drawnImage(run.page);
      expect(difference(actual, expected).off).toBe(0);
      expect(outgoing(run.asked)).toEqual([]);
      expect(run.errors).toEqual([]);
    } finally {
      await run.close();
    }
  }, 120_000);
});
