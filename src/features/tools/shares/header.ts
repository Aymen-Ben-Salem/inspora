import type { ShareLookup } from "./open";

// The proxy looks a short link up before the page renders (an outage then answers 503) and hands the page what it
// found in this request header. The proxy sets it on every request for a /s/ address, so one sent by a browser
// never arrives; the page still reads it as strictly as anything else (request.ts). Kept light: the proxy loads it.

export const SHARE_HEADER = "x-inspora-tool-share";
export const NO_SHARE = "missing";

/** The header's value for what the proxy found (a live link or nothing). */
export function shareHeader(lookup: Exclude<ShareLookup, { kind: "not-found" }>): string {
  if (lookup.kind === "missing") return NO_SHARE;
  const { id, code, title, previewKey } = lookup.share;
  return Buffer.from(JSON.stringify({ id, code, title, previewKey }), "utf8").toString("base64url");
}
