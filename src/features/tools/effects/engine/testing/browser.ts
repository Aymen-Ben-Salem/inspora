import { readdir, readFile } from "node:fs/promises";
import { createServer, type Server } from "node:http";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { type Browser, chromium, type Page } from "playwright-core";
import sharp from "sharp";
import { CARD, cardPixels } from "./card";

// The Node side of the GPU tests: bundles the engine (testing/page.ts and the worker), serves it with the test card
// from a local port, and opens it in headless Chromium on SwiftShader, the same software GPU on any machine.
// Needs Playwright's headless Chromium for playwright-core's version: `npx playwright-core install chromium-headless-shell`.
// The effects' own fonts are served where the site serves them, so the worker loads them as it does on the site.

const here = (path: string) => fileURLToPath(new URL(path, import.meta.url));
const FONTS = "/tools/effects/fonts/";

/** The test card as a PNG file. */
export const cardPng = () => sharp(Buffer.from(cardPixels()), { raw: { width: CARD.width, height: CARD.height, channels: 4 } }).png().toBuffer();

export type Harness = {
  readonly page: Page;
  readonly url: string;
  /** Serves more files (pictures) at a path. */
  serve(path: string, body: Buffer | Uint8Array, type: string): void;
  /** Errors the page or its worker reported. */
  readonly errors: string[];
  close(): Promise<void>;
};

async function bundle(entry: string): Promise<string> {
  const out = await build({ entryPoints: [entry], bundle: true, format: "esm", platform: "browser", target: "es2022", write: false, logLevel: "silent", alias: { "@": here("../../../../..") } });
  return out.outputFiles[0].text;
}

export async function openHarness(): Promise<Harness> {
  const files = new Map<string, { body: string | Buffer | Uint8Array; type: string }>();
  const [pageJs, workerJs, card] = await Promise.all([bundle(here("./page.ts")), bundle(here("../worker.ts")), cardPng()]);
  const fontDir = here(`../../../../../../public${FONTS}`);
  for (const name of await readdir(fontDir)) if (name.endsWith(".woff2")) files.set(FONTS + name, { body: await readFile(fontDir + name), type: "font/woff2" });
  files.set("/", { body: '<!doctype html><meta charset="utf-8"><script type="module" src="/page.js"></script>', type: "text/html" });
  files.set("/page.js", { body: pageJs, type: "text/javascript" });
  files.set("/worker.js", { body: workerJs, type: "text/javascript" });
  files.set("/card.png", { body: card, type: "image/png" });
  const server: Server = createServer((req, res) => {
    const file = files.get(new URL(req.url ?? "/", "http://x").pathname);
    if (!file) return res.writeHead(404).end();
    res.writeHead(200, { "content-type": file.type, "cache-control": "no-store" }).end(file.body);
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  const url = `http://127.0.0.1:${typeof address === "object" && address ? address.port : 0}`;
  const browser: Browser = await chromium.launch({ headless: true, args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"] });
  const page = await browser.newPage();
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  page.on("console", (m) => m.type() === "error" && errors.push(m.text())); // its workers' too: Playwright sends them both ways
  await page.goto(`${url}/`);
  await page.waitForFunction(() => "H" in window);
  return {
    page,
    url,
    serve: (path, body, type) => files.set(path, { body, type }),
    errors,
    async close() {
      await browser.close();
      await new Promise((resolve) => server.close(resolve));
    },
  };
}

/** Pixels from the page (base64, rows top first) as bytes. */
export const bytesOf = (b64: string) => new Uint8Array(Buffer.from(b64, "base64"));
