import { buildCustomRoute } from "next/dist/lib/build-custom-route";
import { expect, it } from "vitest";

import nextConfig from "../../next.config";

// The headers next.config gives a path. Each rule is matched with the regex Next builds for it (the one Vercel
// routes with); every matching rule applies in order, and of two that set the same header the later one wins.
async function headersFor(path: string) {
  const headers = new Map<string, string>();
  for (const rule of await nextConfig.headers!()) {
    if (!new RegExp(buildCustomRoute("header", rule).regex).test(path)) continue;
    for (const { key, value } of rule.headers) headers.set(key.toLowerCase(), value);
  }
  return headers;
}

it("lets only the site itself frame its pages", async () => {
  for (const path of ["/", "/posts/a-post", "/sponsor", "/sponsor/dashboard", "/sponsor/dashboard/campaigns", "/admin/upload", "/sign-in", "/api/anything", "/brand/inspora-icon-v1.svg", "/tools", "/tools/backgrounds", "/tools/backgrounds/s/abc"]) {
    const headers = await headersFor(path);
    expect(headers.get("x-frame-options"), path).toBe("SAMEORIGIN");
    expect(headers.get("content-security-policy"), path).toBe("frame-ancestors 'self'");
  }
});

it("lets nothing frame the MCP consent pages", async () => {
  for (const path of ["/connect/mcp", "/connect/mcp/done"]) {
    const headers = await headersFor(path);
    expect(headers.get("x-frame-options"), path).toBe("DENY");
    expect(headers.get("content-security-policy"), path).toMatch(/^frame-ancestors 'none';/);
  }
});
