import { expect, it } from "vitest";
import { isToolsPreviewEnabled } from "./preview";

it("enables the tools only outside production deployments", () => {
  expect(isToolsPreviewEnabled({ VERCEL_ENV: "production", DATA_ENVIRONMENT: "preview" })).toBe(false);
  expect(isToolsPreviewEnabled({ DATA_ENVIRONMENT: "production" })).toBe(false);
  expect(isToolsPreviewEnabled({})).toBe(false);
  expect(isToolsPreviewEnabled({ VERCEL_ENV: "preview" })).toBe(true);
  expect(isToolsPreviewEnabled({ DATA_ENVIRONMENT: "preview" })).toBe(true);
});
