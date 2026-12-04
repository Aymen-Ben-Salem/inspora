import { isMcpPreviewEnabled } from "@/features/inspiration/preview";

/**
 * Tools stay on Preview until they launch with the MCP: the same rule as the MCP page.
 * Only access.ts asks this; everything else asks access.ts.
 */
export function isToolsPreviewEnabled(values: Record<string, string | undefined> = process.env) {
  return isMcpPreviewEnabled(values);
}
