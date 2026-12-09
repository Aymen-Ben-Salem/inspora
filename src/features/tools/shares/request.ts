import type { DesignFormat } from "../designs/format";
import { designSettings } from "../designs/settings";
import type { ToolSlug } from "../list";
import { NO_SHARE } from "./header";
import { MAX_SHARE_TITLE, SHARE_ID } from "./ids";
import { type OpenShare, PREVIEW_KEY } from "./open";

/**
 * The live link the proxy's header names for this tool, read with the tool's own format, else null (nothing there,
 * or a value that doesn't read).
 */
export function shareFromHeader(value: string | null, tool: ToolSlug, format: DesignFormat): OpenShare | null {
  if (!value || value === NO_SHARE || value.length > 4096 || !/^[A-Za-z0-9_-]+$/.test(value)) return null;
  try {
    const { id, code, title, previewKey } = JSON.parse(Buffer.from(value, "base64url").toString("utf8")) as Record<string, unknown>;
    const settings = designSettings(format, code)?.settings;
    const fits =
      typeof id === "string" && SHARE_ID.test(id) &&
      typeof title === "string" && title.length > 0 && [...title].length <= MAX_SHARE_TITLE &&
      typeof previewKey === "string" && PREVIEW_KEY.test(previewKey) && previewKey === `tools/${tool}/shares/${id}.jpg`;
    return settings && fits ? { id, tool, code: settings.code, title, previewKey } : null;
  } catch {
    return null;
  }
}
