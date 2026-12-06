import { createHash } from "node:crypto";
import { afterEach, describe, expect, it, vi } from "vitest";
import nextConfig from "../../../../../next.config";
import { GET } from "./route";

const deployTo = (environment: "production" | "preview") => {
  vi.stubEnv("VERCEL_ENV", environment);
  vi.stubEnv("DATA_ENVIRONMENT", environment);
};
afterEach(() => vi.unstubAllEnvs());

describe("the embed page", () => {
  it("is a 404 on production", async () => {
    deployTo("production");
    const response = GET();
    expect(response.status).toBe(404);
    expect(await response.text()).not.toContain("<canvas");
  });

  it("on Preview, is one canvas and the site's own player, with no inline script", async () => {
    deployTo("preview");
    const response = GET();
    expect(response.status).toBe(200);
    expect(response.headers.get("Content-Type")).toBe("text/html; charset=utf-8");
    const html = await response.text();
    expect(html).toContain('<canvas aria-hidden="true"></canvas>');
    expect(html.match(/<script\b[^>]*>/g)).toEqual(['<script src="/tools/backgrounds/scripts/embed.js" defer>']);
    expect(html).not.toMatch(/\son[a-z]+=/);
  });

  it("lets any site frame it, and runs only its own script and its one style block", async () => {
    deployTo("preview");
    const response = GET();
    const policy = response.headers.get("Content-Security-Policy")!;
    const rules = Object.fromEntries(policy.split("; ").map((rule) => [rule.split(" ")[0], rule.split(" ").slice(1)]));
    expect(rules["frame-ancestors"]).toEqual(["*"]);
    expect(rules["script-src"]).toEqual(["'self'"]);
    expect(rules["default-src"]).toEqual(["'none'"]);
    const style = (await response.text()).match(/<style>([^<]*)<\/style>/)![1];
    expect(rules["style-src"]).toEqual([`'sha256-${createHash("sha256").update(style).digest("base64")}'`]);
    expect(response.headers.get("X-Frame-Options")).toBeNull();
    expect(response.headers.get("X-Robots-Tag")).toBe("noindex");
    expect(response.headers.get("X-Content-Type-Options")).toBe("nosniff");
  });
});

describe("framing the tools", () => {
  it("is refused for every tools page but the embed page", async () => {
    const rules = (await nextConfig.headers!()).filter((rule) => rule.headers.some((h) => h.key === "Content-Security-Policy" && h.value === "frame-ancestors 'self'"));
    // the sources as Next reads them: a named segment with its own pattern
    const matches = (path: string) =>
      rules.some((rule) => {
        const pattern = rule.source.replace(/:path\((.*)\)$/, "($1)");
        return new RegExp(`^${pattern}$`).test(path);
      });
    for (const path of ["/tools", "/tools/backgrounds", "/tools/backgrounds/dev/looks", "/tools/backgrounds/embedded", "/tools/backgrounds/embed/x"]) expect(matches(path), path).toBe(true);
    expect(matches("/tools/backgrounds/embed")).toBe(false);
    for (const rule of rules) expect(rule.headers).toContainEqual({ key: "X-Frame-Options", value: "SAMEORIGIN" });
  });
});
