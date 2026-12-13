import { unstable_doesMiddlewareMatch } from "next/experimental/testing/server";
import { NextRequest } from "next/server";
import type { NextFetchEvent } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const clerk = vi.hoisted(() => vi.fn());
vi.mock("@clerk/nextjs/server", () => ({ clerkMiddleware: () => clerk }));
vi.mock("@/auth/config", () => ({ getClerkAuthorizedParties: () => [], isClerkConfigured: () => true }));
const lookup = vi.hoisted(() => vi.fn());
vi.mock("@/features/tools/shares/lookup", () => ({ lookUpShareNow: lookup }));

import proxy, { config } from "./proxy";

const site = "https://www.inspora.design";
const notServed = `${site}/_tools-not-served`;
const event = {} as NextFetchEvent;
const toolsUrls = ["/tools", "/tools/backgrounds", "/tools/backgrounds/s/abc", "/tools/backgrounds/embed", "/tools/backgrounds/dev/looks", "/tools/backgrounds/dev/effects", "/tools/backgrounds/dev/presets", "/tools/effects", "/tools/effects/s/abc", "/tools/unknown"];
const get = (path: string) => proxy(new NextRequest(site + path), event);
const serverAction = (path: string) => proxy(new NextRequest(site + path, { method: "POST", headers: { "next-action": "save-design" } }), event);
const deployTo = (environment: "production" | "preview") => {
  vi.stubEnv("VERCEL_ENV", environment);
  vi.stubEnv("DATA_ENVIRONMENT", environment);
};
beforeEach(() => {
  clerk.mockReset();
  lookup.mockReset();
  lookup.mockResolvedValue({ kind: "missing" });
});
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

describe("short links in the proxy", () => {
  const id = "abcdefghijklmnop";
  const live = { kind: "live", share: { id, tool: "backgrounds", code: "AQID", title: "Folio · After Shader Dial by @raul", previewKey: `tools/backgrounds/shares/${id}.jpg` } };
  const request = (method: string, path = `/tools/backgrounds/s/${id}`, headers: Record<string, string> = {}) => proxy(new NextRequest(site + path, { method, headers }), event);
  const handedOn = (response: Response | void | undefined | null) => (response ? response.headers.get("x-middleware-request-x-inspora-tool-share") : undefined);

  it("looks a link up before the page renders and hands the page what it found, with noindex", async () => {
    deployTo("preview");
    lookup.mockResolvedValueOnce(live);
    const response = await request("GET");
    expect(lookup).toHaveBeenCalledWith("backgrounds", id);
    expect(response?.headers.get("x-middleware-next")).toBe("1");
    expect(JSON.parse(Buffer.from(handedOn(response)!, "base64url").toString("utf8"))).toEqual({ id, code: "AQID", title: live.share.title, previewKey: live.share.previewKey });
    expect(response?.headers.get("x-robots-tag")).toBe("noindex");
    expect(clerk).not.toHaveBeenCalled();
  });

  it("opens the editor for an unknown or taken-down link, and replaces a header the browser sent", async () => {
    deployTo("preview");
    const response = await request("GET", `/tools/backgrounds/s/${id}`, { "x-inspora-tool-share": Buffer.from(JSON.stringify(live.share)).toString("base64url") });
    expect(handedOn(response)).toBe("missing");
    expect(response?.headers.get("x-middleware-rewrite")).toBeNull();
  });

  it("never lets a share header a browser sent reach any tools page, nor a Server Action", async () => {
    deployTo("preview");
    const forged = { "x-inspora-tool-share": Buffer.from(JSON.stringify(live.share)).toString("base64url") };
    for (const path of ["/tools", "/tools/backgrounds", "/tools/effects", "/tools/effects/s/abc/x"]) {
      const response = await request("GET", path, forged);
      expect(response?.headers.get("x-middleware-next"), path).toBe("1");
      expect(handedOn(response), path).toBeNull();
      expect(response?.headers.get("x-middleware-override-headers")?.split(","), path).not.toContain("x-inspora-tool-share");
    }
    // without one, a page passes on as before
    expect((await request("GET", "/tools/effects"))?.headers.get("x-middleware-override-headers")).toBeNull();
    // a Server Action that brings one is refused before Clerk; the editor's own pass
    for (const path of ["/tools/backgrounds", `/tools/backgrounds/s/${id}`]) {
      expect((await request("POST", path, { ...forged, "next-action": "create-share-link" }))?.status, path).toBe(400);
    }
    expect(clerk).not.toHaveBeenCalled();
    await request("POST", `/tools/backgrounds/s/${id}`, { "next-action": "create-share-link" });
    expect(clerk).toHaveBeenCalledOnce();
    expect(lookup).not.toHaveBeenCalled();
  });

  it("answers HEAD like GET", async () => {
    deployTo("preview");
    lookup.mockResolvedValueOnce(live);
    expect((await request("HEAD"))?.headers.get("x-middleware-next")).toBe("1");
  });

  it("gives an address no link can have the site's 404 page", async () => {
    deployTo("preview");
    lookup.mockResolvedValueOnce({ kind: "not-found" });
    expect((await request("GET", "/tools/backgrounds/s/NOT_AN_ID"))?.headers.get("x-middleware-rewrite")).toBe(notServed);
  });

  it("answers 503, never cached, when the link can't be looked up", async () => {
    deployTo("preview");
    lookup.mockRejectedValueOnce(new Error("database down"));
    vi.spyOn(console, "error").mockImplementationOnce(() => undefined);
    const response = await request("GET");
    expect(response?.status).toBe(503);
    expect(response?.headers.get("cache-control")).toBe("no-store");
    expect(response?.headers.get("retry-after")).toBe("30");
    expect(await response?.text()).toContain("briefly unavailable");
    lookup.mockRejectedValueOnce(new Error("database down"));
    vi.spyOn(console, "error").mockImplementationOnce(() => undefined);
    const head = await request("HEAD");
    expect([head?.status, await head?.text()]).toEqual([503, ""]);
  });

  it("allows GET and HEAD only, apart from the editor's Server Actions", async () => {
    deployTo("preview");
    for (const method of ["POST", "PUT", "PATCH", "DELETE", "OPTIONS"]) {
      const response = await request(method);
      expect(response?.status, method).toBe(405);
      expect(response?.headers.get("allow"), method).toBe("GET, HEAD");
    }
    expect(lookup).not.toHaveBeenCalled();
    await request("POST", `/tools/backgrounds/s/${id}`, { "next-action": "create-share-link" });
    expect(clerk).toHaveBeenCalledOnce();
    expect(lookup).not.toHaveBeenCalled();
  });

  it("isn't reached on production: the 404 comes first", async () => {
    deployTo("production");
    expect((await request("GET"))?.headers.get("x-middleware-rewrite")).toBe(notServed);
    expect(lookup).not.toHaveBeenCalled();
  });
});
