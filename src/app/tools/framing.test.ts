import { getPathMatch } from "next/dist/shared/lib/router/utils/path-match";
import { describe, expect, it } from "vitest";
import nextConfig from "../../../next.config";

describe("framing the tools", () => {
  it("is refused to other sites on every tools page", async () => {
    const rules = (await nextConfig.headers!()).filter((rule) => rule.headers.some((h) => h.key === "Content-Security-Policy" && h.value === "frame-ancestors 'self'"));
    // a header rule's source, matched as Next matches it
    const matches = (path: string) => rules.some((rule) => getPathMatch(rule.source, { strict: true, removeUnnamedParams: true })(path) !== false);
    for (const path of ["/tools", "/tools/backgrounds", "/tools/backgrounds/s/abc", "/tools/backgrounds/dev/looks", "/tools/backgrounds/embed"]) expect(matches(path), path).toBe(true);
    expect(matches("/toolset")).toBe(false);
    for (const rule of rules) expect(rule.headers).toContainEqual({ key: "X-Frame-Options", value: "SAMEORIGIN" });
  });
});
