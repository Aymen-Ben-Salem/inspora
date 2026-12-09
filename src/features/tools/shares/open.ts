import type { ToolsData } from "../db";
import type { DesignFormat, DesignFormats } from "../designs/format";
import { readSettings } from "../designs/settings";
import type { ToolSlug } from "../list";
import { SHARE_ID, SHARE_SEGMENT } from "./ids";
import { type LiveShare, findShare, liveShare } from "./repository";

// Opening a short link: what /tools/<tool>/s/<id> shows. The proxy looks the address up before anything renders,
// so an outage can answer 503 and an address no link can have a 404 (see src/proxy.ts).

/** Where a tool's short link lives. */
export const sharePath = (tool: ToolSlug, id: string) => `/tools/${tool}/s/${id}`;

/** Where a short link's preview picture is stored (public media; the media cleanup never looks under tools/). */
export const sharePreviewKey = (tool: ToolSlug, id: string) => `tools/${tool}/shares/${id}.jpg`;
export const PREVIEW_KEY = /^tools\/[a-z]+\/shares\/[a-z2-7]{16}\.jpg$/;

/** A live short link as its page and the editor get it. */
export type OpenShare = { id: string; tool: ToolSlug; code: string; title: string; previewKey: string };

/** What a /s/ address shows: a live link, nothing (an unknown or taken-down id), or an address no link can have. */
export type ShareLookup = { kind: "live"; share: OpenShare } | { kind: "missing" } | { kind: "not-found" };

function openShare(format: DesignFormat, share: LiveShare): OpenShare | null {
  const settings = readSettings(format, share.settings);
  return settings && PREVIEW_KEY.test(share.previewKey) ? { id: share.id, tool: share.tool, code: settings.code, title: share.title, previewKey: share.previewKey } : null;
}

/**
 * Looks up a /s/ address for a tool, whose format `formats` finds (the tools' registry, from lookup.ts). A database
 * that can't answer throws: the caller answers 503.
 */
export async function lookUpShare(data: ToolsData, tool: ToolSlug, segment: string, formats: DesignFormats): Promise<ShareLookup> {
  // A tool with no short links yet has no /s/ addresses: the site's 404, without asking the database.
  const format = formats(tool);
  if (!format || !SHARE_SEGMENT.test(segment)) return { kind: "not-found" };
  if (!SHARE_ID.test(segment)) return { kind: "missing" };
  const live = liveShare(await data.read((db) => findShare(db, segment)));
  const share = live && live.tool === tool ? openShare(format, live) : null;
  return share ? { kind: "live", share } : { kind: "missing" };
}
