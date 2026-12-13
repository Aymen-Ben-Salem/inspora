// A design's code is bytes written as base64url without padding, so it fits an address's hash (/tools/<tool>#<code>)
// and needs no server. Both tools read their codes with these, as strictly as they write them.

const ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";

export function toBase64Url(bytes: ArrayLike<number>): string {
  let out = "";
  for (let i = 0; i < bytes.length; i += 3) {
    const n = (bytes[i] << 16) | ((bytes[i + 1] ?? 0) << 8) | (bytes[i + 2] ?? 0);
    out += ALPHABET[(n >> 18) & 63] + ALPHABET[(n >> 12) & 63];
    if (i + 1 < bytes.length) out += ALPHABET[(n >> 6) & 63];
    if (i + 2 < bytes.length) out += ALPHABET[n & 63];
  }
  return out;
}

/** The bytes of a base64url text, or null: only its 64 letters, no padding, and nothing in the unused bits. */
export function fromBase64Url(text: string): number[] | null {
  if (text.length % 4 === 1) return null;
  const values: number[] = [];
  for (let i = 0; i < text.length; i++) {
    const value = ALPHABET.indexOf(text[i]);
    if (value < 0) return null;
    values.push(value);
  }
  const rest = values.length % 4;
  const lastValue = values.at(-1) ?? 0;
  if ((rest === 2 && lastValue & 15) || (rest === 3 && lastValue & 3)) return null;
  const bytes: number[] = [];
  for (let i = 0; i < values.length; i += 4) {
    const n = (values[i] << 18) | (values[i + 1] << 12) | ((values[i + 2] ?? 0) << 6) | (values[i + 3] ?? 0);
    bytes.push((n >> 16) & 255);
    if (i + 2 < values.length) bytes.push((n >> 8) & 255);
    if (i + 3 < values.length) bytes.push(n & 255);
  }
  return bytes;
}

/**
 * The code in an address's hash, or null when there is none. Next can repeat a kept page's hash ("#a#b"), so the
 * last part is the one.
 */
export function codeFromHash(hash: string): string | null {
  const code = hash.split("#").pop()?.trim() ?? "";
  return code ? code : null;
}
