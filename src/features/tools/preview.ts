import { isMcpPreviewEnabled } from "@/features/inspiration/preview";

/** Tools stay on Preview until they launch with the MCP: the same rule as the MCP page. */
export function isToolsPreviewEnabled(values: Record<string, string | undefined> = process.env) {
  return isMcpPreviewEnabled(values);
}
