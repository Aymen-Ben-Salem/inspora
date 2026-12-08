import { afterEach, describe, expect, it, vi } from "vitest";
import { anyone, canOpenToolsPath } from "@/features/tools/access";
import EffectsDevLayout from "./layout";

// The engine test (Image Effects ticket 03) is for the team on Preview: production never serves it.
const NOT_FOUND = "NEXT_HTTP_ERROR_FALLBACK;404";
const deployTo = (environment: "production" | "preview") => {
  vi.stubEnv("VERCEL_ENV", environment);
  vi.stubEnv("DATA_ENVIRONMENT", environment);
};
afterEach(() => vi.unstubAllEnvs());

describe("/tools/effects/dev", () => {
  it("is a 404 on production, before anything renders and in the layout", () => {
    deployTo("production");
    expect(canOpenToolsPath(anyone, "/tools/effects/dev/engine-test")).toBe(false);
    expect(() => EffectsDevLayout({ children: null })).toThrow(NOT_FOUND);
  });

  it("is served on Preview", () => {
    deployTo("preview");
    expect(canOpenToolsPath(anyone, "/tools/effects/dev/engine-test")).toBe(true);
    expect(EffectsDevLayout({ children: "engine test" })).toBe("engine test");
  });
});
