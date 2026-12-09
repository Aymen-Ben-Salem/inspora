import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { TOOLS } from "./list";

// Code every tool shares never reaches into one tool's own folder, so adding a tool never means editing shared code
// for it. Each tool plugs in at a seam instead. The one module that names each tool's own is the registry of design
// formats, as the tools list names the tools; the shared code is handed it as an argument, and only by the server's
// entry points (its actions, and the lookup the proxy loads). Tests may still use a real tool's designs as examples.

const SRC = fileURLToPath(new URL("../../", import.meta.url));
const SHARED = ["features/tools", "components/tools"].map((folder) => path.join(SRC, folder));
/** Each tool's own folders: features/tools/<tool> and components/tools/<tool>. */
const TOOL_FOLDERS = SHARED.flatMap((folder) => TOOLS.map((tool) => path.join(folder, tool.slug)));
/** The modules that name every tool's own, as the tools list names the tools. */
const REGISTRIES = [path.join(SRC, "features/tools/formats.ts")];

const inside = (file: string, folder: string) => file === folder || file.startsWith(folder + path.sep);
const toolFolder = (file: string) => TOOL_FOLDERS.find((folder) => inside(file, folder)) ?? null;

/** The shared folders' source files, without the tools' own folders and without tests. */
function sharedFiles(folder: string): string[] {
  return readdirSync(folder, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(folder, entry.name);
    if (entry.isDirectory()) return toolFolder(full) ? [] : sharedFiles(full);
    return /\.(ts|tsx|mts)$/.test(entry.name) && !/\.test\.tsx?$/.test(entry.name) ? [full] : [];
  });
}

/** Where a file's imports (static, re-exports and dynamic) lead, for those inside this project. */
function importsOf(file: string): { specifier: string; target: string }[] {
  const text = readFileSync(file, "utf8");
  return [...text.matchAll(/(?:\bfrom\s*|\bimport\s*\(\s*|\bimport\s+)["']([^"']+)["']/g)].flatMap(([, specifier]) => {
    if (specifier.startsWith("@/")) return [{ specifier, target: path.join(SRC, specifier.slice(2)) }];
    if (specifier.startsWith(".")) return [{ specifier, target: path.resolve(path.dirname(file), specifier) }];
    return [];
  });
}

describe("code the tools share", () => {
  it("is found where the check looks", () => {
    const files = SHARED.flatMap(sharedFiles).map((file) => path.relative(SRC, file).split(path.sep).join("/"));
    expect(files).toEqual(expect.arrayContaining(["features/tools/designs/service.ts", "features/tools/export/video.ts", "components/tools/panel.tsx"]));
    expect(files.some((file) => file.includes("/backgrounds/") || file.includes("/effects/"))).toBe(false);
  });

  it("never imports from a tool's own folder, except in the registry that names each tool's format", () => {
    const reaches = SHARED.flatMap(sharedFiles)
      .filter((file) => !REGISTRIES.includes(file))
      .flatMap((file) => importsOf(file).filter(({ target }) => toolFolder(target)).map(({ specifier }) => `${path.relative(SRC, file).split(path.sep).join("/")} imports ${specifier}`));
    expect(reaches).toEqual([]);
  });

  it("catches an import that does", () => {
    const registry = importsOf(REGISTRIES[0]);
    expect(registry.some(({ target }) => toolFolder(target))).toBe(true);
  });

  it("is handed the registry only by the server's entry points", () => {
    const registry = (target: string) => REGISTRIES.some((file) => file === target || file === `${target}.ts`);
    const users = SHARED.flatMap(sharedFiles).filter((file) => importsOf(file).some(({ target }) => registry(target)));
    expect(users.length).toBeGreaterThan(0);
    const elsewhere = users.filter((file) => !/^\s*(?:"use server"|'use server');|^import ["']server-only["'];/m.test(readFileSync(file, "utf8")));
    expect(elsewhere.map((file) => path.relative(SRC, file).split(path.sep).join("/"))).toEqual([]);
  });
});
