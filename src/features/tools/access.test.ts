import { describe, expect, it } from "vitest";
import { anyone, canOpenToolsPath, canSaveTools, canUseTool, canUseToolDevPages, canUseTools, toolLimits, toolsFor, toolsLimits, toolsSite } from "./access";
import { TOOLS } from "./list";

const signedIn = { userId: "user_123" };
const backgrounds = TOOLS.find((tool) => tool.slug === "backgrounds")!;
const finishedBackgrounds = { ...backgrounds, finished: true };
const unfinishedBackgrounds = { ...backgrounds, finished: false };

describe("where the tools are served", () => {
  it("serves them on Preview only until they launch", () => {
    expect(toolsSite({ VERCEL_ENV: "preview" })).toBe("preview");
    expect(toolsSite({ DATA_ENVIRONMENT: "preview" })).toBe("preview");
    expect(toolsSite({ VERCEL_ENV: "production", DATA_ENVIRONMENT: "preview" })).toBeNull();
    expect(toolsSite({ VERCEL_ENV: "production", DATA_ENVIRONMENT: "production" })).toBeNull();
    expect(toolsSite({ DATA_ENVIRONMENT: "development" })).toBeNull();
    expect(toolsSite({})).toBeNull();
  });

  it("lets anyone with the Preview link use the tools, and nobody where they're off", () => {
    expect(canUseTools(anyone, "preview")).toBe(true);
    expect(canUseTools(signedIn, "preview")).toBe(true);
    expect(canUseTools(anyone, null)).toBe(false);
    expect(canUseTools(signedIn, null)).toBe(false);
  });

  it("needs an Inspora sign-in to save designs and make short links", () => {
    expect(canSaveTools(signedIn, "preview")).toBe(true);
    expect(canSaveTools(anyone, "preview")).toBe(false);
    expect(canSaveTools(signedIn, null)).toBe(false);
  });

  it("bounds what a signed-in account keeps and makes, and gives no limits to anyone who can't save", () => {
    expect(toolsLimits(signedIn, "preview")).toEqual({ savedDesigns: 500, shareLinks: { perHour: 30, perDay: 200 } });
    expect(toolsLimits(anyone, "preview")).toBeNull();
    expect(toolsLimits(signedIn, null)).toBeNull();
  });

  it("lets an account save and share in a tool only where it can use that tool", () => {
    expect(toolLimits(signedIn, "backgrounds", "preview")).toEqual(toolsLimits(signedIn, "preview"));
    expect(toolLimits(signedIn, "backgrounds", "launched", [finishedBackgrounds])).toEqual(toolsLimits(signedIn, "launched"));
    // a tool not finished yet, on the launched site; a tool that doesn't exist; anyone signed out
    expect(toolLimits(signedIn, "backgrounds", "launched", [unfinishedBackgrounds])).toBeNull();
    expect(toolLimits(signedIn, "nothing", "preview")).toBeNull();
    expect(toolLimits(anyone, "backgrounds", "preview")).toBeNull();
    expect(toolLimits(signedIn, "backgrounds", null)).toBeNull();
  });
});

describe("the tools list", () => {
  it("marks Moving Backgrounds finished after the quality pass, and Image Effects unfinished", () => {
    expect(TOOLS.map((tool) => [tool.slug, tool.finished])).toEqual([["backgrounds", true], ["effects", false]]);
  });

  it("serves Image Effects on Preview only while it's unfinished", () => {
    expect(canUseTool(anyone, "effects", "preview")).toBe(true);
    expect(canUseTool(anyone, "effects", "launched")).toBe(false);
    expect(canUseTool(signedIn, "effects", null)).toBe(false);
    expect(toolsFor(anyone, "launched").map((tool) => tool.slug)).toEqual(["backgrounds"]);
  });

  it("lists and serves an unfinished tool on Preview, where the page tags it In progress", () => {
    expect(toolsFor(anyone, "preview", [unfinishedBackgrounds])).toEqual([unfinishedBackgrounds]);
    expect(canUseTool(anyone, "backgrounds", "preview", [unfinishedBackgrounds])).toBe(true);
  });

  it("lists and serves finished tools only on the launched site", () => {
    expect(toolsFor(anyone, "launched", [unfinishedBackgrounds])).toEqual([]);
    expect(canUseTool(anyone, "backgrounds", "launched", [unfinishedBackgrounds])).toBe(false);
    expect(toolsFor(anyone, "launched", [finishedBackgrounds])).toEqual([finishedBackgrounds]);
    expect(canUseTool(anyone, "backgrounds", "launched", [finishedBackgrounds])).toBe(true);
  });

  it("lists and serves nothing where the tools are off, finished or not", () => {
    expect(toolsFor(anyone, null, [finishedBackgrounds])).toEqual([]);
    expect(canUseTool(signedIn, "backgrounds", null, [finishedBackgrounds])).toBe(false);
  });
});

describe("tools URLs, as the proxy asks before anything renders", () => {
  const urls = ["/tools", "/tools/", "/tools/backgrounds", "/tools/backgrounds/s/abc", "/tools/backgrounds/embed", "/tools/effects", "/tools/effects/s/abc", "/tools/unknown"];

  it("serves every /tools URL on Preview and none where the tools are off", () => {
    for (const url of urls) {
      expect(canOpenToolsPath(anyone, url, "preview"), url).toBe(true);
      expect(canOpenToolsPath(signedIn, url, null), url).toBe(false);
    }
  });

  it("serves an unfinished tool's URLs, and a /tools page listing nothing, on Preview only", () => {
    expect(canOpenToolsPath(anyone, "/tools/backgrounds/s/abc", "launched", [unfinishedBackgrounds])).toBe(false);
    expect(canOpenToolsPath(anyone, "/tools", "launched", [unfinishedBackgrounds])).toBe(false);
    expect(canOpenToolsPath(anyone, "/tools/backgrounds/s/abc", "launched", [finishedBackgrounds])).toBe(true);
    expect(canOpenToolsPath(anyone, "/tools", "launched", [finishedBackgrounds])).toBe(true);
    for (const url of ["/tools/effects", "/tools/effects/s/abc", "/tools/effects/dev/looks"]) expect(canOpenToolsPath(anyone, url, "launched"), url).toBe(false);
  });

  it("serves a tool's team pages (/dev) on Preview only, even once the tool is finished", () => {
    expect(canUseToolDevPages(anyone, "backgrounds", "preview")).toBe(true);
    expect(canUseToolDevPages(anyone, "backgrounds", "launched", [finishedBackgrounds])).toBe(false);
    expect(canUseToolDevPages(signedIn, "backgrounds", null)).toBe(false);
    for (const dev of ["/tools/backgrounds/dev/looks", "/tools/backgrounds/dev/effects", "/tools/backgrounds/dev/presets"]) {
      expect(canOpenToolsPath(anyone, dev, "preview"), dev).toBe(true);
      expect(canOpenToolsPath(anyone, dev, "launched", [finishedBackgrounds]), dev).toBe(false);
      expect(canOpenToolsPath(signedIn, dev, null), dev).toBe(false);
    }
    expect(canOpenToolsPath(anyone, "/tools/backgrounds/s/abc", "launched", [finishedBackgrounds])).toBe(true);
  });

  it("leaves other URLs alone", () => {
    for (const url of ["/", "/toolshed", "/posts/tools", "/api/tools"]) expect(canOpenToolsPath(anyone, url, null), url).toBe(true);
  });
});
