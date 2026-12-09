import { SITE_URL } from "@/lib/seo";
import { type Credit, creditLine } from "../credits/credit";

// Credits written into the files themselves, so they survive a download and a re-upload: PNG text chunks (Software,
// Author, Source) with an sRGB tag, a JPG comment, a WebP's XMP and a GIF comment. Videos carry the credit in their
// file name. Plain byte surgery on what the browser encoded; nothing is decoded or re-encoded.

/** What a file says about itself: the tool and the design's link, and the work the design is after. */
export type FileCredits = {
  /** "Inspora Moving Backgrounds, https://www.inspora.design/tools/backgrounds#<code>". */
  software: string;
  /** The credits as one line ("After Shader Dial by @raul_dronca"); null for a design of Inspora's own. */
  author: string | null;
  /** The lead work's page on Inspora; null when there is none. */
  source: string | null;
};

/**
 * A file's credits: `software` names the tool with the design's link; the credits go in as one line, and the page of
 * the `lead` work (else of the first credited work that has one) as the source.
 */
export function creditsForFile(software: string, credits: readonly Credit[], lead: Credit | null): FileCredits {
  const withLink = credits.find((c) => c.href) ?? null;
  const page = lead?.href ?? withLink?.href ?? null;
  return {
    software,
    author: credits.length ? creditLine(credits) : null,
    source: page ? `${SITE_URL}${page}` : null,
  };
}

/** The credits as one line of text, for formats with a single comment (JPG, GIF). */
export function creditComment(file: FileCredits): string {
  return [file.software, file.author, file.source].filter(Boolean).join(" · ");
}

// ---- PNG ---------------------------------------------------------------------------------------------------

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

/** The CRC-32 PNG and GIF use, of bytes[start, end). */
export function crc32(bytes: Uint8Array, start = 0, end = bytes.length): number {
  let c = 0xffffffff;
  for (let i = start; i < end; i++) c = CRC_TABLE[(c ^ bytes[i]) & 255] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

const ascii = (text: string) => Uint8Array.from(text, (ch) => ch.charCodeAt(0));
const utf8 = (text: string) => new TextEncoder().encode(text);
const latin1 = (text: string) => ([...text].every((ch) => ch.codePointAt(0)! <= 0xff) ? Uint8Array.from(text, (ch) => ch.charCodeAt(0)) : null);

function concat(parts: readonly Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((n, part) => n + part.length, 0));
  let at = 0;
  for (const part of parts) {
    out.set(part, at);
    at += part.length;
  }
  return out;
}

function pngChunk(type: string, data: Uint8Array): Uint8Array {
  const out = new Uint8Array(12 + data.length);
  const view = new DataView(out.buffer);
  view.setUint32(0, data.length);
  out.set(ascii(type), 4);
  out.set(data, 8);
  view.setUint32(8 + data.length, crc32(out, 4, 8 + data.length));
  return out;
}

/** A text chunk: tEXt while the text is Latin-1 (what it holds), iTXt in UTF-8 otherwise. */
function pngText(keyword: string, text: string): Uint8Array {
  const plain = latin1(text);
  if (plain) return pngChunk("tEXt", concat([ascii(keyword), new Uint8Array([0]), plain]));
  // keyword, 0, not compressed, method 0, no language tag, 0, no translated keyword, 0, then the text
  return pngChunk("iTXt", concat([ascii(keyword), new Uint8Array([0, 0, 0, 0, 0]), utf8(text)]));
}

const PNG_SIGNATURE = [137, 80, 78, 71, 13, 10, 26, 10];

/** The chunks of a PNG: type and where each starts. Null when the bytes aren't a PNG. */
export function pngChunks(png: Uint8Array): { type: string; at: number; length: number }[] | null {
  if (png.length < 33 || PNG_SIGNATURE.some((b, i) => png[i] !== b)) return null;
  const view = new DataView(png.buffer, png.byteOffset, png.byteLength);
  const chunks: { type: string; at: number; length: number }[] = [];
  for (let at = 8; at + 12 <= png.length; ) {
    const length = view.getUint32(at);
    const type = String.fromCharCode(png[at + 4], png[at + 5], png[at + 6], png[at + 7]);
    chunks.push({ type, at, length });
    at += 12 + length;
    if (type === "IEND") break;
  }
  return chunks;
}

/**
 * The PNG tagged sRGB (unless it already says its colour space) with the credits as text chunks, all right after
 * the header, where readers look first. Bytes that aren't a PNG come back as they are.
 */
export function withPngCredits(png: Uint8Array, file: FileCredits): Uint8Array {
  const chunks = pngChunks(png);
  if (!chunks || chunks[0]?.type !== "IHDR") return png;
  const afterHeader = chunks[0].at + 12 + chunks[0].length;
  const tagged = chunks.some((c) => c.type === "sRGB" || c.type === "iCCP");
  const added = [
    ...(tagged ? [] : [pngChunk("sRGB", new Uint8Array([0]))]), // perceptual
    pngText("Software", file.software),
    ...(file.author ? [pngText("Author", file.author)] : []),
    ...(file.source ? [pngText("Source", file.source)] : []),
  ];
  return concat([png.subarray(0, afterHeader), ...added, png.subarray(afterHeader)]);
}

// ---- JPG ---------------------------------------------------------------------------------------------------

/**
 * The JPG with the credits in a comment segment, after the APPn segments (JFIF, a colour profile) where readers
 * expect it. Bytes that aren't a JPG come back as they are.
 */
export function withJpegComment(jpeg: Uint8Array, text: string): Uint8Array {
  if (jpeg.length < 4 || jpeg[0] !== 0xff || jpeg[1] !== 0xd8) return jpeg;
  let at = 2;
  while (at + 4 <= jpeg.length && jpeg[at] === 0xff && jpeg[at + 1] >= 0xe0 && jpeg[at + 1] <= 0xef) at += 2 + ((jpeg[at + 2] << 8) | jpeg[at + 3]);
  if (at > jpeg.length) return jpeg;
  const body = utf8(text).subarray(0, 65533);
  const segment = new Uint8Array(4 + body.length);
  segment.set([0xff, 0xfe, (body.length + 2) >> 8, (body.length + 2) & 255]);
  segment.set(body, 4);
  return concat([jpeg.subarray(0, at), segment, jpeg.subarray(at)]);
}

// ---- WebP --------------------------------------------------------------------------------------------------

const escapeXml = (text: string) => text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/** An XMP packet with the credits: the tool, the credit line as the creator, the work's page as the source. */
export function xmpPacket(file: FileCredits): string {
  return [
    `<?xpacket begin="\u{feff}" id="W5M0MpCehiHzreSzNTczkc9d"?>`,
    `<x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">`,
    `<rdf:Description rdf:about="" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:xmp="http://ns.adobe.com/xap/1.0/">`,
    `<xmp:CreatorTool>${escapeXml(file.software)}</xmp:CreatorTool>`,
    file.author ? `<dc:creator><rdf:Seq><rdf:li>${escapeXml(file.author)}</rdf:li></rdf:Seq></dc:creator>` : "",
    file.source ? `<dc:source>${escapeXml(file.source)}</dc:source>` : "",
    `</rdf:Description></rdf:RDF></x:xmpmeta>`,
    `<?xpacket end="r"?>`,
  ].join("");
}

function riffChunk(type: string, data: Uint8Array): Uint8Array {
  const out = new Uint8Array(8 + data.length + (data.length & 1)); // padded to an even size
  const view = new DataView(out.buffer);
  out.set(ascii(type), 0);
  view.setUint32(4, data.length, true);
  out.set(data, 8);
  return out;
}

type RiffChunk = { type: string; data: Uint8Array };

/** The chunks of a WebP. Null when the bytes aren't one. */
export function webpChunks(webp: Uint8Array): RiffChunk[] | null {
  const tag = (at: number) => String.fromCharCode(webp[at], webp[at + 1], webp[at + 2], webp[at + 3]);
  if (webp.length < 20 || tag(0) !== "RIFF" || tag(8) !== "WEBP") return null;
  const view = new DataView(webp.buffer, webp.byteOffset, webp.byteLength);
  const chunks: RiffChunk[] = [];
  for (let at = 12; at + 8 <= webp.length; ) {
    const size = view.getUint32(at + 4, true);
    if (at + 8 + size > webp.length) return null;
    chunks.push({ type: tag(at), data: webp.subarray(at + 8, at + 8 + size) });
    at += 8 + size + (size & 1);
  }
  return chunks;
}

/** The picture's size and whether it has alpha, from a simple WebP's image chunk. */
function webpCanvas(image: RiffChunk): { width: number; height: number; alpha: boolean } | null {
  const d = image.data;
  if (image.type === "VP8 " && d.length >= 10 && d[3] === 0x9d && d[4] === 0x01 && d[5] === 0x2a) {
    return { width: (d[6] | (d[7] << 8)) & 0x3fff, height: (d[8] | (d[9] << 8)) & 0x3fff, alpha: false };
  }
  if (image.type === "VP8L" && d.length >= 5 && d[0] === 0x2f) {
    const bits = (d[1] | (d[2] << 8) | (d[3] << 16) | (d[4] << 24)) >>> 0;
    return { width: (bits & 0x3fff) + 1, height: ((bits >>> 14) & 0x3fff) + 1, alpha: Boolean((bits >>> 28) & 1) };
  }
  return null;
}

const XMP_FLAG = 0x04;
const ALPHA_FLAG = 0x10;

/**
 * The WebP with the credits as XMP. A simple WebP becomes an extended one (a VP8X header that says XMP follows),
 * its picture untouched. Bytes that aren't a WebP come back as they are.
 */
export function withWebpCredits(webp: Uint8Array, file: FileCredits): Uint8Array {
  const chunks = webpChunks(webp);
  if (!chunks?.length) return webp;
  const xmp = riffChunk("XMP ", utf8(xmpPacket(file)));
  let body: Uint8Array[];
  const first = chunks[0];
  if (first.type === "VP8X") {
    const header = first.data.slice();
    header[0] |= XMP_FLAG;
    body = [riffChunk("VP8X", header), ...chunks.slice(1).filter((c) => c.type !== "XMP ").map((c) => riffChunk(c.type, c.data)), xmp];
  } else {
    const canvas = webpCanvas(first);
    if (!canvas) return webp;
    const header = new Uint8Array(10);
    header[0] = XMP_FLAG | (canvas.alpha ? ALPHA_FLAG : 0);
    const w = canvas.width - 1;
    const h = canvas.height - 1;
    header.set([w & 255, (w >> 8) & 255, (w >> 16) & 255, h & 255, (h >> 8) & 255, (h >> 16) & 255], 4);
    body = [riffChunk("VP8X", header), ...chunks.map((c) => riffChunk(c.type, c.data)), xmp];
  }
  const size = body.reduce((n, part) => n + part.length, 4);
  const head = new Uint8Array(12);
  head.set(ascii("RIFF"), 0);
  new DataView(head.buffer).setUint32(4, size, true);
  head.set(ascii("WEBP"), 8);
  return concat([head, ...body]);
}

// ---- GIF ---------------------------------------------------------------------------------------------------

/** A GIF comment extension holding the text, in sub-blocks of at most 255 bytes. */
export function gifComment(text: string): Uint8Array {
  const body = utf8(text);
  const parts: number[] = [0x21, 0xfe];
  for (let at = 0; at < body.length; at += 255) {
    const piece = body.subarray(at, at + 255);
    parts.push(piece.length, ...piece);
  }
  parts.push(0);
  return Uint8Array.from(parts);
}
