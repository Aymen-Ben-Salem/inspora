import type { DesignFormat } from "../designs/format";
import { designSettings } from "../designs/settings";
import type { ToolSlug } from "../list";
import { NO_SHARE } from "./header";
import { MAX_SHARE_TITLE, SHARE_ID } from "./ids";
import { type OpenShare, PREVIEW_KEY, type ShareLookup } from "./open";

/** The header's fields, read as strictly as anything a request brings; null when it names no link. */
function headerFields(value: string | null, tool: ToolSlug): { id: string; title: string; previewKey: string; code: unknown } | null {
  if (!value || value === NO_SHARE || value.length > 4096 || !/^[A-Za-z0-9_-]+$/.test(value)) return null;
  try {
    const { id, code, title, previewKey } = JSON.parse(Buffer.from(value, "base64url").toString("utf8")) as Record<string, unknown>;
    const fits =
      typeof id === "string" && SHARE_ID.test(id) &&
      typeof title === "string" && title.length > 0 && [...title].length <= MAX_SHARE_TITLE &&
      typeof previewKey === "string" && PREVIEW_KEY.test(previewKey) && previewKey === `tools/${tool}/shares/${id}.jpg`;
    return fits ? { id, title, previewKey, code } : null;
  } catch {
    return null;
  }
}

/**
 * The live link the proxy's header names for this tool, read with the tool's own format, else null (nothing there,
 * a value that doesn't read, or a link whose code the header couldn't carry: see shareFromRequest).
 */
export function shareFromHeader(value: string | null, tool: ToolSlug, format: DesignFormat): OpenShare | null {
  const fields = headerFields(value, tool);
  const settings = fields && designSettings(format, fields.code)?.settings;
  return fields && settings ? { id: fields.id, tool, code: settings.code, title: fields.title, previewKey: fields.previewKey } : null;
}

/**
 * The live link the proxy's header names, with its code: from the header, or, for a code too long for a header
 * (header.ts), looked up again by its id. Null when there is none. A database that can't answer throws.
 */
export async function shareFromRequest(value: string | null, tool: ToolSlug, format: DesignFormat, lookUp: (tool: ToolSlug, id: string) => Promise<ShareLookup>): Promise<OpenShare | null> {
  const inline = shareFromHeader(value, tool, format);
  if (inline) return inline;
  const fields = headerFields(value, tool);
  if (!fields || fields.code !== undefined) return null;
  // the lookup reads the stored code with the same format, as strictly as the header's
  const found = await lookUp(tool, fields.id);
  return found.kind === "live" ? found.share : null;
}
