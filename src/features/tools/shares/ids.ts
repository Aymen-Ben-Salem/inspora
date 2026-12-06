import { createHash } from "node:crypto";

// A short link's id is a hash of everything it shows: the tool, the design's code, the title the tool wrote and the
// preview picture. The same design shared again is the same link, and a link can never be pointed at anything
// else. 80 bits, written as 16 lower-case base32 letters and digits.

/** A short link's id as the tool makes them. */
export const SHARE_ID = /^[a-z2-7]{16}$/;

/** What a /s/ address may hold at all (the route's rule); anything else is a 404 without a lookup. */
export const SHARE_SEGMENT = /^[a-z0-9-]{1,64}$/;

/** The longest title a short link has, in characters (the database holds it to this). */
export const MAX_SHARE_TITLE = 300;

const BASE32 = "abcdefghijklmnopqrstuvwxyz234567";

function lengthOf(bytes: Uint8Array) {
  const prefix = Buffer.alloc(4);
  prefix.writeUInt32BE(bytes.length);
  return prefix;
}

export type ShareContent = { tool: string; code: string; title: string; image: Uint8Array };

/** The id of a short link showing this. Each part is length-prefixed, so no two different parts read the same. */
export function shareId({ tool, code, title, image }: ShareContent): string {
  const hash = createHash("sha256");
  for (const part of [Buffer.from(tool, "utf8"), Buffer.from(code, "utf8"), Buffer.from(title, "utf8"), image]) {
    hash.update(lengthOf(part));
    hash.update(part);
  }
  const digest = hash.digest();
  let id = "";
  let buffer = 0;
  let bits = 0;
  for (const byte of digest.subarray(0, 10)) {
    buffer = ((buffer << 8) | byte) & 0xfff;
    bits += 8;
    while (bits >= 5) {
      bits -= 5;
      id += BASE32[(buffer >> bits) & 31];
    }
  }
  return id;
}
