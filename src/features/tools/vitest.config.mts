import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";
export default defineConfig({
  resolve: { alias: { "@": fileURLToPath(new URL("../../", import.meta.url)) } },
  test: { include: ["src/features/tools/**/*.test.{ts,tsx}", "src/app/tools/**/*.test.{ts,tsx}", "src/proxy.tools.test.ts"] },
});
