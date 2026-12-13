import type { ShareLookup } from "./open";

// The proxy looks a short link up before the page renders (an outage then answers 503) and hands the page what it
// found in this request header. The proxy sets it on every request for a /s/ address, so one sent by a browser
// never arrives; the page still reads it as strictly as anything else (request.ts). Kept light: the proxy loads it.

export const SHARE_HEADER = "x-inspora-tool-share";
export const NO_SHARE = "missing";

/**
 * The longest code the header carries: with the longest title it stays under the 4 KB the page reads. An Image
 * Effects code can be far longer (painted masks, text), so the header names that link without it, and the page reads
 * its code from the database (request.ts).
 */
export const MAX_INLINE_CODE_LENGTH = 1536;

/** The header's value for what the proxy found (a live link or nothing). */
export function shareHeader(lookup: Exclude<ShareLookup, { kind: "not-found" }>): string {
  if (lookup.kind === "missing") return NO_SHARE;
  const { id, code, title, previewKey } = lookup.share;
  const fields = code.length <= MAX_INLINE_CODE_LENGTH ? { id, code, title, previewKey } : { id, title, previewKey };
  return Buffer.from(JSON.stringify(fields), "utf8").toString("base64url");
}
