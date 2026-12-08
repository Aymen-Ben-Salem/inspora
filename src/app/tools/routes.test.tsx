import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@/components/site-navbar", () => ({ SiteNavbar: () => null }));
vi.mock("@/components/tools/backgrounds/live-cover", () => ({ LiveCover: () => null }));
vi.mock("next/link", () => ({
  default: ({ href, children, ...props }: { href: string; children: ReactNode }) => <a href={href} {...props}>{children}</a>,
}));

import BackgroundsDevLayout from "./backgrounds/dev/layout";
import BackgroundsLayout from "./backgrounds/layout";
import EffectsLayout from "./effects/layout";
import ToolsLayout from "./layout";
import ToolsPage from "./page";

const NOT_FOUND = "NEXT_HTTP_ERROR_FALLBACK;404";
const deployTo = (environment: "production" | "preview") => {
  vi.stubEnv("VERCEL_ENV", environment);
  vi.stubEnv("DATA_ENVIRONMENT", environment);
};
afterEach(() => vi.unstubAllEnvs());

describe("/tools on production", () => {
  it("is a 404 on every page", () => {
    deployTo("production");
    expect(() => ToolsLayout({ children: null })).toThrow(NOT_FOUND);
    expect(() => BackgroundsLayout({ children: null })).toThrow(NOT_FOUND);
    expect(() => BackgroundsDevLayout({ children: null })).toThrow(NOT_FOUND);
    expect(() => EffectsLayout({ children: null })).toThrow(NOT_FOUND);
    expect(() => ToolsPage()).toThrow(NOT_FOUND);
  });

  it("has no route handler or server action that doesn't ask access.ts", () => {
    // The proxy 404s /tools URLs and pages sit behind the layouts above, but route handlers (route.ts,
    // opengraph-image…) skip layouts, API routes sit outside /tools, and actions need the viewer.
    const root = fileURLToPath(new URL("../../../", import.meta.url));
    const routeFile = /(^|[\\/])(route|opengraph-image|twitter-image|icon|apple-icon|sitemap|robots|manifest)\.[^\\/]+$/;
    const asksAccess = /from\s+["'](@\/features\/tools\/access|(\.\.?\/)+access)["']/;
    const unguarded = ["src/app/tools", "src/app/api/tools", "src/features/tools", "src/components/tools"]
      .filter((folder) => existsSync(join(root, folder)))
      .flatMap((folder) => readdirSync(join(root, folder), { recursive: true, withFileTypes: true }))
      .filter((entry) => entry.isFile() && !/\.test\.tsx?$/.test(entry.name))
      .map((entry) => relative(root, join(entry.parentPath, entry.name)))
      .filter((file) => {
        const source = readFileSync(join(root, file), "utf8");
        const handler = file.startsWith(join("src", "app")) && routeFile.test(file);
        const action = /["']use server["']/.test(source);
        return (handler || action) && !asksAccess.test(source);
      });
    expect(unguarded).toEqual([]);
  });
});

describe("/tools on Preview", () => {
  it("serves every page", () => {
    deployTo("preview");
    expect(ToolsLayout({ children: "tools" })).toBe("tools");
    expect(BackgroundsLayout({ children: "backgrounds" })).toBe("backgrounds");
    expect(BackgroundsDevLayout({ children: "contact sheet" })).toBe("contact sheet");
    expect(EffectsLayout({ children: "effects" })).toBe("effects");
  });

  it("lists every tool and tags the unfinished ones In progress", () => {
    deployTo("preview");
    const html = renderToStaticMarkup(<ToolsPage />);
    expect(html).toContain('href="/tools/backgrounds"');
    expect(html).toContain("<h2>Moving Backgrounds</h2>");
    expect(html).toContain('href="/tools/effects"');
    expect(html).toMatch(/<h2>Image Effects<span[^>]*>In progress<\/span><\/h2>/);
  });
});
