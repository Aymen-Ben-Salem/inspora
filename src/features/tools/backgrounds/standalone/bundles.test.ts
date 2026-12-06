import { build } from "esbuild";
import { describe, expect, it } from "vitest";
// @ts-expect-error: a plain .mjs script, without types
import { BUNDLES } from "../../../../../scripts/build-tools-bundles.mjs";
import { EFFECTS } from "../effects";
import { LOOKS } from "../looks";

// The standalone scripts, bundled as `npm run build` bundles them (in memory here).

type Options = { outfile: string } & Record<string, unknown>;

/** Whether the bundle holds the text, as written or as an escaped string (a minifier may write either). */
const holds = (code: string, text: string) => code.includes(text) || code.includes(JSON.stringify(text).slice(1, -1));

async function bundle(name: string): Promise<string> {
  const options = (BUNDLES as Options[]).find((b) => b.outfile.replace(/\\/g, "/").endsWith(`/${name}`))!;
  const result = await build({ ...options, write: false, logLevel: "silent" });
  return result.outputFiles[0].text;
}

describe("the runtime exported code carries", () => {
  it("is the renderer alone: no look's or effect's shaders", async () => {
    const code = await bundle("runtime.min.js");
    for (const look of LOOKS) expect(holds(code, look.glsl), look.id).toBe(false);
    for (const effect of EFFECTS) expect(holds(code, effect.glsl), effect.id).toBe(false);
    expect(code.length).toBeLessThan(60_000);
  }, 30_000);

  it("keeps the shaders' MIT notice, and nothing that would end a <script>", async () => {
    const code = await bundle("runtime.min.js");
    expect(code.startsWith('"use strict";var InsporaBackground=')).toBe(true);
    expect(code).toContain("Copyright (c) 2014 David Hoskins.");
    expect(code).not.toMatch(/<\/script|<!--/i);
  }, 30_000);

  it("loads where there's no page, as a server rendering a React component does", async () => {
    const code = await bundle("runtime.min.js");
    const scope: { InsporaBackground?: { play: unknown } } = {};
    new Function("scope", `${code};scope.InsporaBackground = InsporaBackground;`)(scope);
    expect(typeof scope.InsporaBackground?.play).toBe("function");
  }, 30_000);
});

describe("the embed page's player", () => {
  it("draws every look and effect, and keeps the MIT notice", async () => {
    const code = await bundle("embed.js");
    for (const look of LOOKS) expect(holds(code, look.glsl), look.id).toBe(true);
    for (const effect of EFFECTS) expect(holds(code, effect.glsl), effect.id).toBe(true);
    expect(code).toContain("Copyright (c) 2014 David Hoskins.");
  }, 30_000);
});
