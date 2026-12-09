import { settleOrigin, type Origin } from "../credits";
import { effectById } from "../effects";
import type { EffectSetting } from "../effects/types";
import { customSize, isFrame, type Frame } from "../frames";
import { isLookId } from "../looks";
import type { LookId } from "../looks/types";
import { presetById } from "../presets";
import { archivePalette } from "../../color/archive-palettes";
import { CUSTOM_FRAME_CODE, EFFECT_CODES, FRAME_CODES, LOOK_CODES, PALETTE_CODES, PRESET_CODES } from "./tables";

// The long link: a design as a short binary code in the address's hash (/tools/backgrounds#<code>), so a link
// needs no server. Version 1, in bytes:
//
//   0      version (1)
//   1      look (LOOK_CODES)
//   2      flags: bit 0 mirror left–right, bit 1 mirror top–bottom; the others 0
//   3      frame (FRAME_CODES, or 255: a custom size, its width and height at the end)
//   4      preset (0 none, else PRESET_CODES[n - 1])
//   5      palette (0 none, else PALETTE_CODES[n - 1])
//   6–9    size, warp, speed, extra in hundredths: size 0.5 + n/100 (n ≤ 150), warp and extra ≤ 100, speed ≤ 200
//   10     seed (the arrangement)
//   11–14  centre x, y: two 16-bit numbers, -1 + n/1000 (n ≤ 2000)
//   15     colours, 2 to 6, then 3 bytes each
//   then   effects, 0 to 29, then 4 bytes each: effect (EFFECT_CODES), first and second setting in hundredths
//          (≤ 100), and the modes (the first in the low 4 bits, the second in the high 4)
//   then   for a custom frame, its width and height: two 16-bit numbers (64–8192, at most 8:1)
//
// written as base64url without padding. Every field is checked against its bounds and the code must end exactly
// where the design does; anything else is no design at all (null), and the editor opens on its default. A preset
// or palette this version doesn't know only loses its credit. Numbers are big-endian. Server-safe: short links
// (ticket 09) check stored settings with the same decoder.

export const LINK_VERSION = 1;

/** No code is longer than this; a longer hash is refused before it is read. The longest v1 design is 207 characters. */
export const MAX_CODE_LENGTH = 400;

/** A design as a link carries it: everything but the colour locks (the editor's own). */
export type LinkDesign = {
  look: LookId;
  colours: string[];
  size: number;
  warp: number;
  speed: number;
  extra: number;
  seed: number;
  centre: [number, number];
  mirror: [boolean, boolean];
  effects: EffectSetting[];
  frame: Frame;
  origin: Origin;
};

/** What encoding reads: a LinkDesign, or anything shaped like one (the editor's design). */
export type LinkDesignInput = {
  look: LookId;
  colours: readonly string[];
  size: number;
  warp: number;
  speed: number;
  extra: number;
  seed: number;
  centre: readonly [number, number];
  mirror?: readonly [boolean, boolean];
  effects?: readonly EffectSetting[];
  frame: Frame;
  origin: Origin;
};

const ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";

function toBase64Url(bytes: readonly number[]): string {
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
function fromBase64Url(text: string): number[] | null {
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

const clamp = (value: number, min: number, max: number) => (Number.isFinite(value) ? Math.max(min, Math.min(max, value)) : min);
/** A setting in hundredths from `min`. */
const hundredths = (value: number, min: number, max: number) => Math.round((clamp(value, min, max) - min) * 100);
const centreStep = (value: number) => Math.round((clamp(value, -1, 1) + 1) * 1000);
const u16 = (n: number) => [(n >> 8) & 255, n & 255];

function colourBytes(hex: string): number[] {
  const value = /^#?([0-9a-f]{6})$/i.exec(hex.trim())?.[1] ?? "000000";
  return [0, 2, 4].map((i) => Number.parseInt(value.slice(i, i + 2), 16));
}

function frameCode(frame: Frame): number {
  const index = (FRAME_CODES as readonly string[]).indexOf(frame);
  if (index >= 0) return index;
  return customSize(frame) ? CUSTOM_FRAME_CODE : 0;
}

/** The design's long-link code (no "#"). Values out of their bounds are brought into them. */
export function encodeDesign(design: LinkDesignInput): string {
  const mirror = design.mirror ?? [false, false];
  const colours = design.colours.slice(0, 6);
  while (colours.length < 2) colours.push(colours[0] ?? "#000000");
  const seen = new Set<string>();
  const effects = (design.effects ?? []).filter((effect) => {
    const known = (EFFECT_CODES as readonly string[]).includes(effect.id) && !seen.has(effect.id);
    seen.add(effect.id);
    return known;
  });
  const frame = frameCode(design.frame);
  const presetCode = (PRESET_CODES as readonly string[]).indexOf(design.origin.preset ?? "") + 1;
  const paletteCode = (PALETTE_CODES as readonly string[]).indexOf(design.origin.palette ?? "") + 1;
  const bytes = [
    LINK_VERSION,
    Math.max(0, (LOOK_CODES as readonly string[]).indexOf(design.look)),
    (mirror[0] ? 1 : 0) | (mirror[1] ? 2 : 0),
    frame,
    presetCode,
    paletteCode,
    hundredths(design.size, 0.5, 2),
    hundredths(design.warp, 0, 1),
    hundredths(design.speed, 0, 2),
    hundredths(design.extra, 0, 1),
    Math.round(clamp(design.seed, 0, 255)),
    ...u16(centreStep(design.centre[0])),
    ...u16(centreStep(design.centre[1])),
    colours.length,
    ...colours.flatMap(colourBytes),
    effects.length,
    ...effects.flatMap((effect) => [
      (EFFECT_CODES as readonly string[]).indexOf(effect.id),
      hundredths(effect.a, 0, 1),
      hundredths(effect.b, 0, 1),
      (clamp(effect.modes[0] ?? 0, 0, 15) & 15) | ((clamp(effect.modes[1] ?? 0, 0, 15) & 15) << 4),
    ]),
  ];
  if (frame === CUSTOM_FRAME_CODE) {
    const [width, height] = customSize(design.frame)!;
    bytes.push(...u16(width), ...u16(height));
  }
  return toBase64Url(bytes);
}

/** Thrown inside the decoder when the code breaks a rule; the decoder answers null. */
class Unreadable extends Error {}

function reader(bytes: readonly number[]) {
  let at = 0;
  const byte = (max = 255) => {
    if (at >= bytes.length) throw new Unreadable();
    const value = bytes[at++];
    if (value > max) throw new Unreadable();
    return value;
  };
  const word = (max: number) => {
    const value = (byte() << 8) | byte();
    if (value > max) throw new Unreadable();
    return value;
  };
  return { byte, word, end: () => at === bytes.length };
}

const hex2 = (n: number) => n.toString(16).padStart(2, "0");

function decodeVersion1(bytes: readonly number[]): LinkDesign {
  const read = reader(bytes);
  read.byte(); // the version
  const look = LOOK_CODES[read.byte(LOOK_CODES.length - 1)];
  if (!isLookId(look)) throw new Unreadable();
  const flags = read.byte(3);
  const frameByte = read.byte();
  if (frameByte !== CUSTOM_FRAME_CODE && frameByte >= FRAME_CODES.length) throw new Unreadable();
  const presetByte = read.byte();
  const paletteByte = read.byte();
  const size = (read.byte(150) + 50) / 100;
  const warp = read.byte(100) / 100;
  const speed = read.byte(200) / 100;
  const extra = read.byte(100) / 100;
  const seed = read.byte();
  const centre: [number, number] = [(read.word(2000) - 1000) / 1000, (read.word(2000) - 1000) / 1000];
  const count = read.byte(6);
  if (count < 2) throw new Unreadable();
  const colours = Array.from({ length: count }, () => `#${hex2(read.byte())}${hex2(read.byte())}${hex2(read.byte())}`);
  const effectCount = read.byte(EFFECT_CODES.length);
  const effects: EffectSetting[] = [];
  for (let i = 0; i < effectCount; i++) {
    const id = EFFECT_CODES[read.byte(EFFECT_CODES.length - 1)];
    const effect = effectById(id);
    if (!effect || effects.some((setting) => setting.id === id)) throw new Unreadable();
    const a = read.byte(100) / 100;
    const b = read.byte(100) / 100;
    const modeByte = read.byte();
    const choices = [modeByte & 15, modeByte >> 4];
    // each mode's choice must be one of its options; a mode the effect doesn't have must be 0
    choices.forEach((choice, m) => {
      if (choice >= (effect.modes[m]?.options.length ?? 1)) throw new Unreadable();
    });
    effects.push({ id, a, b, modes: effect.modes.map((_, m) => choices[m]) });
  }
  let frame: Frame = FRAME_CODES[frameByte] ?? "fill";
  if (frameByte === CUSTOM_FRAME_CODE) {
    const custom = `${read.word(65535)}:${read.word(65535)}`;
    if (!customSize(custom)) throw new Unreadable();
    frame = custom as Frame;
  }
  if (!read.end() || !isFrame(frame)) throw new Unreadable();

  // A credit this version can't name (or a preset or palette since removed) is dropped; one the design no longer
  // earns is dropped as it would be in the editor.
  const presetId = presetByte ? PRESET_CODES[presetByte - 1] : undefined;
  const paletteId = paletteByte ? PALETTE_CODES[paletteByte - 1] : undefined;
  const claimed: Origin = { preset: presetById(presetId) ? presetId! : null, palette: archivePalette(paletteId) ? paletteId! : null };
  return {
    look,
    colours,
    size,
    warp,
    speed,
    extra,
    seed,
    centre,
    mirror: [Boolean(flags & 1), Boolean(flags & 2)],
    effects,
    frame,
    origin: settleOrigin({ look, colours }, claimed),
  };
}

/** The design in a long-link code, or null when the code isn't one this version can read in full. */
export function decodeDesign(code: string): LinkDesign | null {
  if (typeof code !== "string" || !code.length || code.length > MAX_CODE_LENGTH) return null;
  const bytes = fromBase64Url(code);
  if (!bytes?.length) return null;
  try {
    switch (bytes[0]) {
      case 1:
        return decodeVersion1(bytes);
      default:
        return null; // a version this one doesn't know: newer, or not a design
    }
  } catch (error) {
    if (error instanceof Unreadable) return null;
    throw error;
  }
}

/**
 * The code in an address's hash, or null when there is none. Next can repeat a kept page's hash ("#a#b"), so the
 * last part is the one.
 */
export function codeFromHash(hash: string): string | null {
  const code = hash.split("#").pop()?.trim() ?? "";
  return code ? code : null;
}
