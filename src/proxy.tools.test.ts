import { unstable_doesMiddlewareMatch } from "next/experimental/testing/server";
import { NextRequest } from "next/server";
import type { NextFetchEvent } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const clerk = vi.hoisted(() => vi.fn());
vi.mock("@clerk/nextjs/server", () => ({ clerkMiddleware: () => clerk }));
vi.mock("@/auth/config", () => ({ getClerkAuthorizedParties: () => [], isClerkConfigured: () => true }));

import proxy, { config } from "./proxy";

const site = "https://www.inspora.design";
const notServed = `${site}/_tools-not-served`;
const event = {} as NextFetchEvent;
const toolsUrls = ["/tools", "/tools/backgrounds", "/tools/backgrounds/s/abc", "/tools/backgrounds/embed", "/tools/backgrounds/dev/looks", "/tools/backgrounds/dev/effects", "/tools/backgrounds/dev/effects/improved", "/tools/unknown"];
const get = (path: string) => proxy(new NextRequest(site + path), event);
const serverAction = (path: string) => proxy(new NextRequest(site + path, { method: "POST", headers: { "next-action": "save-design" } }), event);
const deployTo = (environment: "production" | "preview") => {
  vi.stubEnv("VERCEL_ENV", environment);
  vi.stubEnv("DATA_ENVIRONMENT", environment);
};
beforeEach(() => clerk.mockReset());
afterEach(() => vi.unstubAllEnvs());

describe("the tools in the proxy", () => {
  it("runs for every /tools URL", () => {
    for (const path of toolsUrls) expect(unstable_doesMiddlewareMatch({ config, url: site + path }), path).toBe(true);
  });

  it("answers every /tools URL with the site's 404 page on production, before anything renders", async () => {
    deployTo("production");
    for (const path of [...toolsUrls, "/tools?_rsc=abc"]) {
      expect((await get(path))?.headers.get("x-middleware-rewrite"), path).toBe(notServed);
    }
    expect((await serverAction("/tools/backgrounds"))?.headers.get("x-middleware-rewrite")).toBe(notServed);
    expect(clerk).not.toHaveBeenCalled();
  });

  it("serves the tools on Preview without reading the session, except for their Server Actions", async () => {
    deployTo("preview");
    for (const path of toolsUrls) {
      const response = await get(path);
      expect(response?.headers.get("x-middleware-rewrite"), path).toBeNull();
      expect(response?.headers.get("x-middleware-next"), path).toBe("1");
    }
    expect(clerk).not.toHaveBeenCalled();
    await serverAction("/tools/backgrounds");
    expect(clerk).toHaveBeenCalledOnce();
  });

  it("leaves other routes as they were", async () => {
    deployTo("production");
    await get("/creators/designme");
    expect(clerk).toHaveBeenCalledOnce();
  });
});
