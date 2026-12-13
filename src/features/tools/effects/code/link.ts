import { PALETTE_CODES } from "../../color/palette-codes";
import { poolPalette } from "../../color/palette-pool";
import { fromBase64Url, toBase64Url } from "../../code/base64url";
import { settleCredits } from "../credits";
import {
  CENTRED,
  DEFAULT_MASK,
  EMPTY_PAINT,
  MASK_GRID,
  MASK_LEVELS,
  MAX_LAYERS,
  MAX_TEXTS,
  MAX_TEXT_LENGTH,
  MAX_ZOOM,
  type Blend,
  type Design,
  type Frame,
  type Framing,
  type Layer,
  type Mask,
  type TextBlock,
  allSettings,
  clampFraming,
  clampText,
  cleanWords,
  readValues,
} from "../design";
import { PALETTE_MAX } from "../engine/colour";
import { OPENING_IMAGE, libraryImage } from "../library";
import { presetById } from "../presets";
import { type EffectEntry, type Tone, effectById } from "../table";
import { fontById, snapWeight } from "../text/fonts";
import { LOOK_RANGES } from "../text/look";
import { ALIGN_CODES, BAND_CODES, BLEND_CODES, EFFECT_CODES, FONT_CODES, FRAME_CODES, LIBRARY_CODES, MASK_CODES, PLACEMENT_CODES, PRESET_CODES } from "./tables";

// An Image Effects design as a code: bytes written as base64url, for a long link's hash (/tools/effects#<code>), a
// saved design and a short link, all read by this one decoder. Version 1, in order:
//
//   version (1)
//   flags            bit 0: made on your own picture; the others 0
//   picture          a library picture (LIBRARY_CODES, 16 bits); absent for your own picture
//   frame            FRAME_CODES
//   framing          zoom, x, y; absent for your own picture (the design opens centred)
//   layers           0 to 4, bottom first, each:
//     effect         EFFECT_CODES
//     flags          bit 0 hidden, 1 tone inverted, 2 a preset follows, 3 a palette follows, 4 mask inverted
//     preset         PRESET_CODES (only with its flag); palette, 16 bits, PALETTE_CODES (only with its flag)
//     blend          BLEND_CODES; opacity
//     tone           contrast, light, grain, glow, chroma, vignette
//     values         a count, then each: the setting's key and its value, written as the setting's kind says
//     mask           its kind (MASK_CODES), which kinds' settings follow (bits 0 fade, 1 spot, 2 paint, 3 tone; a
//                    kind left out keeps its defaults), then those: a painted mask is 64 × 64 levels, raw (2 a byte)
//                    or as runs, whichever is shorter
//   texts            0 to 4, each: its words (UTF-8), font (FONT_CODES), weight, size, spacing, line height,
//                    rotation, opacity, x, y, width, alignment, placement, colour, its look's switches, then the
//                    look's shadow, glow, outline and background
//
// A number is written as how many ten-thousandths it is above its field's lowest value, as a varint (LEB128, its
// shortest form), so every number the editor makes (sliders on their steps, values rounded to 4 places) comes back
// exactly, and a drag's 0.4372819 comes back as 0.4373. Text is UTF-8 with its length in bytes. Colours are 3 bytes.
//
// Every field is checked against its bounds, and the code must end exactly where the design does; anything else is
// no design at all (null), and the editor opens on its default. Settings are named by their keys and choices by
// their values, so a setting added to an effect later only takes its default in an older code; a number is read from
// its setting's lowest value, so that must never change, and its highest value and its choices may only grow (a test
// fingerprints them all).
// A preset or palette this version doesn't know only loses its credit; a library picture since taken out of the
// library opens as the opening picture, centred, with the rest of the design.
//
// The code never holds anything about your own picture: not its name, its size or its framing, nor anything worked
// out from it. It says only that the design was made on a picture of yours.

export const CODE_VERSION = 1;

/**
 * No code is longer than this; a longer one is refused before it is read. The longest real designs (four painted
 * masks of noise, four blocks of 200 four-byte characters) come to about 18,000 characters.
 */
export const MAX_CODE_LENGTH = 24_000;

/** The picture as a code names it: a library picture, or a picture of yours, which it never names. */
export type CodePicture = { kind: "library"; id: string } | { kind: "own" };

/** A design as a code carries it. */
export type CodeDesign = Omit<Design, "picture"> & { picture: CodePicture };

const SCALE = 10_000;
type Range = { readonly min: number; readonly max: number };

const TONE_RANGES: Record<Exclude<keyof Tone, "invert">, Range> = {
  contrast: { min: 0.5, max: 2 },
  light: { min: -0.5, max: 0.5 },
  grain: { min: 0, max: 1 },
  glow: { min: 0, max: 1 },
  chroma: { min: 0, max: 1 },
  vignette: { min: 0, max: 1 },
};
const TONE_KEYS = Object.keys(TONE_RANGES) as (keyof typeof TONE_RANGES)[];
const UNIT: Range = { min: 0, max: 1 };
const FRAMING = { zoom: { min: 1, max: MAX_ZOOM }, x: { min: -0.5, max: 0.5 }, y: { min: -0.5, max: 0.5 } };
const MASK_RANGES = {
  fade: { angle: { min: 0, max: 360 }, at: UNIT, soft: UNIT },
  spot: { x: UNIT, y: UNIT, r: { min: 0.02, max: 1 }, soft: UNIT },
  tone: { w: { min: 0.05, max: 1 }, soft: UNIT },
};
const TEXT_RANGES = {
  size: { min: 0.02, max: 0.6 },
  spacing: { min: -0.1, max: 0.5 },
  line: { min: 0.7, max: 2 },
  rotate: { min: -180, max: 180 },
  opacity: UNIT,
  x: UNIT,
  y: UNIT,
  width: { min: 0.08, max: 1 },
};
const TEXT_NUMBERS = Object.keys(TEXT_RANGES) as (keyof typeof TEXT_RANGES)[];
/** A key or a choice's value: short, plain words. */
const MAX_NAME_BYTES = 64;
const CELLS = MASK_GRID * MASK_GRID;
const HEX = /^#[0-9a-f]{6}$/i;
/** The longest varint: 5 bytes hold 35 bits, far past any field (a painted mask's 4,096 cells, a range's steps). */
const MAX_VARINT_BYTES = 5;

// ---------- writing ----------

class Writer {
  readonly bytes: number[] = [];
  byte(n: number) {
    this.bytes.push(n & 255);
  }
  u16(n: number) {
    this.bytes.push((n >> 8) & 255, n & 255);
  }
  varint(n: number) {
    let rest = Math.max(0, Math.floor(n));
    while (rest >= 128) {
      this.bytes.push((rest % 128) | 128);
      rest = Math.floor(rest / 128);
    }
    this.bytes.push(rest);
  }
  num(value: unknown, range: Range) {
    const lo = Math.round(range.min * SCALE);
    const hi = Math.round(range.max * SCALE);
    const k = typeof value === "number" && Number.isFinite(value) ? Math.round(value * SCALE) : lo;
    this.varint(Math.min(hi, Math.max(lo, k)) - lo);
  }
  text(value: string) {
    const bytes = new TextEncoder().encode(value);
    this.varint(bytes.length);
    for (const b of bytes) this.bytes.push(b);
  }
  colour(hex: unknown) {
    const value = typeof hex === "string" && HEX.test(hex) ? hex.slice(1) : "000000";
    for (const i of [0, 2, 4]) this.bytes.push(Number.parseInt(value.slice(i, i + 2), 16));
  }
}

const indexIn = (table: readonly string[], value: unknown) => table.indexOf(value as string);

function writePaint(w: Writer, paint: string) {
  const runs: [number, number][] = [];
  for (const cell of paint) {
    const level = Number.parseInt(cell, 16);
    const last = runs.at(-1);
    if (last && last[0] === level) last[1]++;
    else runs.push([level, 1]);
  }
  const sized = new Writer();
  for (const [level, run] of runs) {
    sized.byte(level);
    sized.varint(run);
  }
  if (sized.bytes.length < CELLS / 2) {
    w.byte(1);
    w.varint(runs.length);
    w.bytes.push(...sized.bytes);
    return;
  }
  w.byte(0);
  for (let i = 0; i < CELLS; i += 2) w.byte((Number.parseInt(paint[i], 16) << 4) | Number.parseInt(paint[i + 1], 16));
}

function writeMask(w: Writer, mask: Mask) {
  const d = DEFAULT_MASK;
  const parts = [
    mask.fade.angle !== d.fade.angle || mask.fade.at !== d.fade.at || mask.fade.soft !== d.fade.soft,
    mask.spot.x !== d.spot.x || mask.spot.y !== d.spot.y || mask.spot.r !== d.spot.r || mask.spot.soft !== d.spot.soft,
    mask.paint !== EMPTY_PAINT && mask.paint.length === CELLS && /^[0-9a-f]+$/.test(mask.paint),
    mask.tone.band !== d.tone.band || mask.tone.w !== d.tone.w || mask.tone.soft !== d.tone.soft,
  ];
  w.byte(Math.max(0, indexIn(MASK_CODES, mask.kind)));
  w.byte(parts.reduce((bits, on, i) => bits | (on ? 1 << i : 0), 0));
  const R = MASK_RANGES;
  if (parts[0]) for (const key of ["angle", "at", "soft"] as const) w.num(mask.fade[key], R.fade[key]);
  if (parts[1]) for (const key of ["x", "y", "r", "soft"] as const) w.num(mask.spot[key], R.spot[key]);
  if (parts[2]) writePaint(w, mask.paint);
  if (parts[3]) {
    w.byte(Math.max(0, indexIn(BAND_CODES, mask.tone.band)));
    w.num(mask.tone.w, R.tone.w);
    w.num(mask.tone.soft, R.tone.soft);
  }
}

/** A colour list as `pal` keeps it ("#rrggbb,…"), else null. */
const palColours = (pal: unknown): string[] | null =>
  typeof pal === "string" && pal.length && pal.split(",").every((c) => HEX.test(c)) ? pal.toLowerCase().split(",").slice(0, PALETTE_MAX) : null;

function writeValues(w: Writer, effect: EffectEntry, values: Readonly<Record<string, number | string>>) {
  const entries: (() => void)[] = [];
  const named = (key: string, write: () => void) => entries.push(() => {
    w.text(key);
    write();
  });
  for (const setting of allSettings(effect)) {
    const value = values[setting.key] ?? setting.value;
    if (setting.type === "number") named(setting.key, () => w.num(typeof value === "number" ? value : setting.value, setting));
    else if (setting.type === "choice") {
      const known = setting.options.some((o) => o.value === value);
      named(setting.key, () => w.text(known ? String(value) : setting.value));
    } else named(setting.key, () => w.text([...String(value)].slice(0, setting.maxLength).join("")));
  }
  if (effect.colours.original) named("colour", () => w.byte(values.colour === "image" ? 1 : 0));
  for (const role of effect.colours.roles) {
    const value = values[role.key];
    named(role.key, () => {
      if (role.optional && value === "") return w.byte(0);
      w.byte(1);
      w.colour(typeof value === "string" && HEX.test(value) ? value : role.value);
    });
  }
  if (effect.colours.palette && typeof values.pal === "string") {
    const colours = palColours(values.pal);
    named("pal", () => {
      w.byte(colours?.length ?? 0);
      for (const c of colours ?? []) w.colour(c);
    });
  }
  w.byte(entries.length);
  for (const entry of entries) entry();
}

function writeLayer(w: Writer, layer: Layer) {
  const effect = effectById(layer.effect) ?? effectById(EFFECT_CODES[0])!;
  const preset = layer.preset === null ? -1 : indexIn(PRESET_CODES, layer.preset);
  const palette = layer.palette === null ? -1 : indexIn(PALETTE_CODES, layer.palette);
  w.byte(indexIn(EFFECT_CODES, effect.id));
  w.byte((layer.hidden ? 1 : 0) | (layer.tone.invert ? 2 : 0) | (preset >= 0 ? 4 : 0) | (palette >= 0 ? 8 : 0) | (layer.mask.invert ? 16 : 0));
  if (preset >= 0) w.byte(preset);
  if (palette >= 0) w.u16(palette);
  w.byte(Math.max(0, indexIn(BLEND_CODES, layer.blend)));
  w.num(layer.opacity, UNIT);
  for (const key of TONE_KEYS) w.num(layer.tone[key], TONE_RANGES[key]);
  writeValues(w, effect, effect.id === layer.effect ? layer.values : {});
  writeMask(w, layer.mask);
}

function writeText(w: Writer, text: TextBlock) {
  w.text(cleanWords(text.text));
  const font = fontById(text.font) ?? fontById(FONT_CODES[0])!;
  w.byte(indexIn(FONT_CODES, font.id));
  w.u16(snapWeight(font, text.weight));
  for (const key of TEXT_NUMBERS) w.num(text[key], TEXT_RANGES[key]);
  w.byte(Math.max(0, indexIn(ALIGN_CODES, text.align)));
  w.byte(Math.max(0, indexIn(PLACEMENT_CODES, text.placement)));
  w.colour(text.colour);
  const { shadow, glow, outline, background } = text;
  w.byte((text.upper ? 1 : 0) | (shadow.on ? 2 : 0) | (glow.on ? 4 : 0) | (outline.on ? 8 : 0) | (background.on ? 16 : 0));
  const R = LOOK_RANGES;
  w.num(shadow.x, R.shadow.x);
  w.num(shadow.y, R.shadow.y);
  w.num(shadow.blur, R.shadow.blur);
  w.colour(shadow.colour);
  w.num(shadow.opacity, R.shadow.opacity);
  w.num(glow.size, R.glow.size);
  w.num(glow.strength, R.glow.strength);
  w.colour(glow.colour);
  w.num(outline.width, R.outline.width);
  w.colour(outline.colour);
  w.num(background.padding, R.background.padding);
  w.num(background.radius, R.background.radius);
  w.colour(background.colour);
  w.num(background.opacity, R.background.opacity);
}

/**
 * The design's code. Your own picture is written as only that: a picture of yours, with no framing. Values out of
 * their bounds are brought into them; what the tables can't name (an effect, a font, a picture) takes the first.
 */
export function encodeDesign(design: Design | CodeDesign): string {
  const w = new Writer();
  const own = design.picture.kind === "own";
  w.byte(CODE_VERSION);
  w.byte(own ? 1 : 0);
  if (design.picture.kind === "library") w.u16(Math.max(0, indexIn(LIBRARY_CODES, design.picture.id)));
  w.byte(Math.max(0, indexIn(FRAME_CODES, design.frame)));
  if (!own) {
    const framing = clampFraming(design.framing);
    w.num(framing.zoom, FRAMING.zoom);
    w.num(framing.x, FRAMING.x);
    w.num(framing.y, FRAMING.y);
  }
  const layers = design.layers.slice(0, MAX_LAYERS);
  w.byte(layers.length);
  for (const layer of layers) writeLayer(w, layer);
  const texts = design.texts.slice(0, MAX_TEXTS);
  w.byte(texts.length);
  for (const text of texts) writeText(w, text);
  return toBase64Url(w.bytes);
}

// ---------- reading ----------

/** Thrown inside the decoder when the code breaks a rule; the decoder answers null. */
class Unreadable extends Error {}

const words = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });

class Reader {
  private at = 0;
  constructor(private readonly bytes: readonly number[]) {}
  byte(max = 255) {
    if (this.at >= this.bytes.length) throw new Unreadable();
    const value = this.bytes[this.at++];
    if (value > max) throw new Unreadable();
    return value;
  }
  u16(max = 65535) {
    const value = (this.byte() << 8) | this.byte();
    if (value > max) throw new Unreadable();
    return value;
  }
  /**
   * A varint in its shortest form, at most `max`, in at most MAX_VARINT_BYTES bytes: more could only be a run of
   * empty continuation bytes, whose scale would reach Infinity and the value NaN, which no bound refuses.
   */
  varint(max: number) {
    let value = 0;
    let scale = 1;
    for (let i = 0; i < MAX_VARINT_BYTES; i++) {
      const b = this.byte();
      if (i > 0 && b === 0) throw new Unreadable(); // a longer form than needed
      value += (b & 127) * scale;
      if (!Number.isFinite(value) || value > max) throw new Unreadable();
      if (!(b & 128)) return value;
      scale *= 128;
    }
    throw new Unreadable();
  }
  num(range: Range) {
    const lo = Math.round(range.min * SCALE);
    const hi = Math.round(range.max * SCALE);
    const value = (lo + this.varint(hi - lo)) / SCALE + 0;
    if (!Number.isFinite(value)) throw new Unreadable();
    return value;
  }
  text(maxBytes: number) {
    const length = this.varint(maxBytes);
    if (this.at + length > this.bytes.length) throw new Unreadable();
    const slice = Uint8Array.from(this.bytes.slice(this.at, this.at + length));
    this.at += length;
    try {
      return words.decode(slice);
    } catch {
      throw new Unreadable();
    }
  }
  colour() {
    return `#${[this.byte(), this.byte(), this.byte()].map((n) => n.toString(16).padStart(2, "0")).join("")}`;
  }
  end() {
    return this.at === this.bytes.length;
  }
}

function readPaint(r: Reader): string {
  if (r.byte(1) === 0) {
    let paint = "";
    for (let i = 0; i < CELLS / 2; i++) {
      const b = r.byte();
      paint += (b >> 4).toString(16) + (b & 15).toString(16);
    }
    return paint;
  }
  const count = r.varint(CELLS);
  let paint = "";
  for (let i = 0; i < count; i++) {
    const level = r.byte(MASK_LEVELS - 1).toString(16);
    const run = r.varint(CELLS - paint.length);
    if (run < 1) throw new Unreadable();
    paint += level.repeat(run);
  }
  if (paint.length !== CELLS) throw new Unreadable();
  return paint;
}

function readMask(r: Reader, invert: boolean): Mask {
  const kind = MASK_CODES[r.byte(MASK_CODES.length - 1)];
  const parts = r.byte(15);
  const d = DEFAULT_MASK;
  const R = MASK_RANGES;
  const fade = parts & 1 ? { angle: r.num(R.fade.angle), at: r.num(R.fade.at), soft: r.num(R.fade.soft) } : d.fade;
  const spot = parts & 2 ? { x: r.num(R.spot.x), y: r.num(R.spot.y), r: r.num(R.spot.r), soft: r.num(R.spot.soft) } : d.spot;
  const paint = parts & 4 ? readPaint(r) : d.paint;
  const tone = parts & 8 ? { band: BAND_CODES[r.byte(BAND_CODES.length - 1)], w: r.num(R.tone.w), soft: r.num(R.tone.soft) } : d.tone;
  return { kind, invert, fade, spot, paint, tone };
}

function readValueSet(r: Reader, effect: EffectEntry): Record<string, number | string> {
  const settings = new Map(allSettings(effect).map((s) => [s.key, s]));
  const roles = new Map(effect.colours.roles.map((role) => [role.key as string, role]));
  const given: Record<string, number | string> = {};
  const count = r.byte(settings.size + roles.size + 2);
  for (let i = 0; i < count; i++) {
    const key = r.text(MAX_NAME_BYTES);
    if (Object.hasOwn(given, key)) throw new Unreadable();
    const setting = settings.get(key);
    const role = roles.get(key);
    if (setting?.type === "number") given[key] = r.num(setting);
    else if (setting?.type === "choice") {
      const value = r.text(MAX_NAME_BYTES);
      if (!setting.options.some((o) => o.value === value)) throw new Unreadable();
      given[key] = value;
    } else if (setting?.type === "word") {
      const value = r.text(setting.maxLength * 4);
      if ([...value].length > setting.maxLength) throw new Unreadable();
      given[key] = value;
    } else if (key === "colour" && effect.colours.original) {
      given[key] = r.byte(1) ? "image" : effect.colours.original.custom.value;
    } else if (role) {
      const set = r.byte(1);
      if (!set && !role.optional) throw new Unreadable();
      given[key] = set ? r.colour() : "";
    } else if (key === "pal" && effect.colours.palette) {
      const length = r.byte(PALETTE_MAX);
      given[key] = Array.from({ length }, () => r.colour()).join(",");
    } else throw new Unreadable();
  }
  return readValues(effect, given);
}

function readLayer(r: Reader, index: number): Layer {
  const effect = effectById(EFFECT_CODES[r.byte(EFFECT_CODES.length - 1)]);
  if (!effect) throw new Unreadable();
  const flags = r.byte(31);
  const presetCode = flags & 4 ? r.byte(PRESET_CODES.length - 1) : -1;
  const paletteCode = flags & 8 ? r.u16(PALETTE_CODES.length - 1) : -1;
  const blend: Blend = BLEND_CODES[r.byte(BLEND_CODES.length - 1)];
  const opacity = r.num(UNIT);
  const tone = { ...effect.tone, invert: Boolean(flags & 2) };
  for (const key of TONE_KEYS) tone[key] = r.num(TONE_RANGES[key]);
  const values = readValueSet(r, effect);
  const mask = readMask(r, Boolean(flags & 16));
  // a code past the tables is no design; a preset made with another effect, or a palette gone from the pool, loses
  // only its credit
  const post = PRESET_CODES[presetCode] ?? null;
  const preset = presetById(post);
  const palette = PALETTE_CODES[paletteCode] ?? null;
  return {
    id: `l${index}`,
    effect: effect.id,
    preset: preset?.kind === "work" && preset.effect === effect.id ? post : null,
    palette: palette && poolPalette(palette) ? palette : null,
    values,
    tone,
    blend,
    opacity,
    mask,
    hidden: Boolean(flags & 1),
  };
}

function readText(r: Reader, index: number): TextBlock {
  const text = r.text(MAX_TEXT_LENGTH * 4);
  if (text !== cleanWords(text)) throw new Unreadable();
  const font = fontById(FONT_CODES[r.byte(FONT_CODES.length - 1)]);
  if (!font) throw new Unreadable();
  const weight = r.u16();
  if (snapWeight(font, weight) !== weight) throw new Unreadable();
  const numbers = Object.fromEntries(TEXT_NUMBERS.map((key) => [key, r.num(TEXT_RANGES[key])])) as Record<(typeof TEXT_NUMBERS)[number], number>;
  const align = ALIGN_CODES[r.byte(ALIGN_CODES.length - 1)];
  const placement = PLACEMENT_CODES[r.byte(PLACEMENT_CODES.length - 1)];
  const colour = r.colour();
  const on = r.byte(31);
  const R = LOOK_RANGES;
  const shadow = { on: Boolean(on & 2), x: r.num(R.shadow.x), y: r.num(R.shadow.y), blur: r.num(R.shadow.blur), colour: r.colour(), opacity: r.num(R.shadow.opacity) };
  const glow = { on: Boolean(on & 4), size: r.num(R.glow.size), strength: r.num(R.glow.strength), colour: r.colour() };
  const outline = { on: Boolean(on & 8), width: r.num(R.outline.width), colour: r.colour() };
  const background = { on: Boolean(on & 16), padding: r.num(R.background.padding), radius: r.num(R.background.radius), colour: r.colour(), opacity: r.num(R.background.opacity) };
  return clampText({ id: `t${index}`, text, font: font.id, weight, ...numbers, align, placement, colour, upper: Boolean(on & 1), shadow, glow, outline, background });
}

function decodeVersion1(bytes: readonly number[]): CodeDesign {
  const r = new Reader(bytes);
  r.byte(); // the version
  const flags = r.byte(1);
  let picture: CodePicture = { kind: "own" };
  // a library picture taken out of the library since: the design opens on the opening picture, centred
  let gone = false;
  if (!(flags & 1)) {
    const id = LIBRARY_CODES[r.u16(LIBRARY_CODES.length - 1)];
    gone = !libraryImage(id);
    picture = { kind: "library", id: gone ? OPENING_IMAGE : id };
  }
  const frame: Frame = FRAME_CODES[r.byte(FRAME_CODES.length - 1)];
  let framing: Framing = CENTRED;
  if (picture.kind === "library") {
    const read = clampFraming({ zoom: r.num(FRAMING.zoom), x: r.num(FRAMING.x), y: r.num(FRAMING.y) });
    if (!gone) framing = read;
  }
  const layers = Array.from({ length: r.byte(MAX_LAYERS) }, (_, i) => readLayer(r, i));
  const texts = Array.from({ length: r.byte(MAX_TEXTS) }, (_, i) => readText(r, i));
  if (!r.end()) throw new Unreadable();
  // a palette's credit the colours don't earn is dropped, as the editor drops it
  return settleCredits({ picture, frame, framing, layers, texts });
}

/** The design in a code, or null when the code isn't one this version can read in full. */
export function decodeDesign(code: unknown): CodeDesign | null {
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
