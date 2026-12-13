import { type ChoiceSetting, EFFECTS, type EffectEntry, type EffectSetting, effectById, type ShowWhen, type Tone } from "./table";
import { layerColours, lum, paletteValue } from "./engine/colour";
import { OPENING_IMAGE, libraryImage } from "./library";
import { type EffectPreset, type LayerValues, type PresetId, presetById } from "./presets";
import { FONTS, fontById, snapWeight } from "./text/fonts";
import { LOOK_DEFAULTS, readLook, type TextLook } from "./text/look";
import { MASK_GRID, MASK_LEVELS } from "./engine/mask-grid";

// The Image Effects tool design: the picture, how it is framed, up to four effect layers and up to four text blocks.
// Everything here is plain data and pure functions; the editor keeps the design in its undo history.

export const MAX_LAYERS = 4;
export const MAX_TEXTS = 4;
export const MAX_TEXT_LENGTH = 200;
export const MAX_ZOOM = 4;
/** A painted mask: 64 × 64 cells of 16 levels. */
export { MASK_GRID, MASK_LEVELS };

export const BLENDS = [
  { id: "source-over", label: "Normal" },
  { id: "multiply", label: "Multiply" },
  { id: "screen", label: "Screen" },
  { id: "overlay", label: "Overlay" },
  { id: "soft-light", label: "Soft light" },
  { id: "darken", label: "Darken" },
  { id: "lighten", label: "Lighten" },
  { id: "difference", label: "Difference" },
  { id: "color", label: "Colour" },
  { id: "luminosity", label: "Luminosity" },
] as const;
export type Blend = (typeof BLENDS)[number]["id"];

export const MASK_KINDS = [
  { id: "none", label: "None" },
  { id: "fade", label: "Fade" },
  { id: "spot", label: "Spot" },
  { id: "paint", label: "Paint" },
  { id: "tone", label: "Tone" },
] as const;
export type MaskKind = (typeof MASK_KINDS)[number]["id"];
export type ToneBand = "shadows" | "mids" | "highlights";

/**
 * Where a layer shows. Each kind keeps its own settings, so trying another kind and coming back loses nothing (a
 * painted mask included). Positions are fractions of the frame, so a mask stays put at any export size.
 */
export type Mask = {
  kind: MaskKind;
  invert: boolean;
  fade: { angle: number; at: number; soft: number };
  spot: { x: number; y: number; r: number; soft: number };
  /** 64 × 64 levels, one hex digit (0–f) a cell, row by row. */
  paint: string;
  tone: { band: ToneBand; w: number; soft: number };
};

export const EMPTY_PAINT = "0".repeat(MASK_GRID * MASK_GRID);
export const DEFAULT_MASK: Mask = {
  kind: "none",
  invert: false,
  fade: { angle: 90, at: 0.5, soft: 0.35 },
  spot: { x: 0.5, y: 0.5, r: 0.32, soft: 0.5 },
  paint: EMPTY_PAINT,
  tone: { band: "shadows", w: 0.4, soft: 0.4 },
};

export type Layer = {
  /** Stable while the layer lives: it keys the list and the undo steps. */
  id: string;
  effect: string;
  /** The preset after a work it was made from, for its credit and the sidebar; null for an effect's own layer. */
  preset: PresetId | null;
  /** The pool palette its colours were taken from (its work's post), for the "Colours from" credit; null for none. */
  palette: string | null;
  values: LayerValues;
  tone: Tone;
  blend: Blend;
  opacity: number;
  mask: Mask;
  hidden: boolean;
};

export const FRAMES = [
  { id: "fill", label: "Fill", use: "The space on screen" },
  { id: "original", label: "Original", use: "The picture’s own shape" },
  { id: "1:1", label: "1:1", use: "Square post" },
  { id: "4:5", label: "4:5", use: "Portrait post" },
  { id: "9:16", label: "9:16", use: "Story, reel" },
  { id: "16:9", label: "16:9", use: "Video, slide" },
  { id: "3:2", label: "3:2", use: "Photo" },
] as const;
export const SPLITS = [
  { id: "x2", label: "2 parts", parts: 2 },
  { id: "x3", label: "3 parts", parts: 3 },
  { id: "x4", label: "4 parts", parts: 4 },
] as const;
export type Frame = (typeof FRAMES)[number]["id"] | (typeof SPLITS)[number]["id"];

/** Split for X: parts of 1:2 in a row, with the gap X leaves between them (6 px for a part 336 px wide). */
export const SPLIT_GAP = 6 / 336;
export const splitParts = (frame: Frame) => SPLITS.find((s) => s.id === frame)?.parts ?? 0;
/** Whether a frame has a shape of its own: not Fill or Original, and not Split for X, whose parts each take one. */
export const fixedFrame = (frame: Frame) => frame !== "fill" && frame !== "original" && !splitParts(frame);

/**
 * Original's shape at most 5:1 either way, as in his build: a long strip neither shrinks to a hairline on the stage nor
 * asks for an export many thousands of pixels long.
 */
export const ORIGINAL_MAX_RATIO = 5;

/** A frame's width over its height; null for Fill, which takes the stage's shape. */
export function frameRatio(frame: Frame, picture: { w: number; h: number }): number | null {
  if (frame === "fill") return null;
  if (frame === "original") return Math.min(ORIGINAL_MAX_RATIO, Math.max(1 / ORIGINAL_MAX_RATIO, picture.w / picture.h));
  const parts = splitParts(frame);
  if (parts) return (parts + (parts - 1) * SPLIT_GAP) / 2;
  const [w, h] = frame.split(":").map(Number);
  return w / h;
}

export const frameName = (frame: Frame) => FRAMES.find((f) => f.id === frame)?.label ?? `Split for X · ${splitParts(frame)}`;

/** How the picture sits in the frame: its centre's offset (fractions of the picture) and a zoom from 1 to 4. */
export type Framing = { x: number; y: number; zoom: number };

/** A point on the frame, as shares of its width and its height. */
export type Point = { readonly x: number; readonly y: number };

/**
 * A brush stroke on a layer's painted mask: from one point of the frame to another, the brush's radius (a share of the
 * frame's long side), whether it erases, and the frame's shape (its width over its height).
 */
export type Stroke = { readonly from: Point; readonly to: Point; readonly brush: number; readonly erase: boolean; readonly aspect: number };
export const CENTRED: Framing = { x: 0, y: 0, zoom: 1 };

export type TextPlacement = "over" | "in" | "inside";
export const TEXT_PLACEMENTS: { id: TextPlacement; label: string; about?: string }[] = [
  { id: "over", label: "Over" },
  { id: "in", label: "In", about: "Drawn into the picture first, so every layer treats it." },
  { id: "inside", label: "Inside", about: "The effect shows only within the letters, over the plain picture." },
];
export type TextAlign = "left" | "center" | "right";

/**
 * A text block: sizes and places are fractions of the frame, so a preview, a 4K export and a split all match. Its
 * look (capitals, and the effects round its letters) is in text/look.ts.
 */
export type TextBlock = TextLook & {
  id: string;
  text: string;
  font: string;
  weight: number;
  /** The type's size, a fraction of the frame's height. */
  size: number;
  /** Letter spacing in em, and line height as a multiple of the size. */
  spacing: number;
  line: number;
  align: TextAlign;
  rotate: number;
  opacity: number;
  colour: string;
  /** The block's centre, and its width, as fractions of the frame. */
  x: number;
  y: number;
  width: number;
  placement: TextPlacement;
};

/** The picture a design is made on: one from the library, or one of yours, which stays on this device. */
export type PictureRef = { kind: "library"; id: string } | { kind: "own"; id: string };

export type Design = {
  picture: PictureRef;
  frame: Frame;
  framing: Framing;
  layers: readonly Layer[];
  texts: readonly TextBlock[];
};

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));

/** Whether two values hold the same plain data (designs are plain data: no dates, maps or cycles). */
export function sameData(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true;
  if (typeof a !== "object" || typeof b !== "object" || a === null || b === null || Array.isArray(a) !== Array.isArray(b)) return false;
  const keys = Object.keys(a);
  if (keys.length !== Object.keys(b).length) return false;
  return keys.every((key) => Object.hasOwn(b, key) && sameData((a as Record<string, unknown>)[key], (b as Record<string, unknown>)[key]));
}

let counter = 0;
/** A short id, unique in this page's life. */
export const newId = (prefix: string) => `${prefix}${Date.now().toString(36)}${(counter++).toString(36)}`;

/** Every setting of an effect, the colour menu's included: the ones the layer's values hold. */
export function allSettings(effect: EffectEntry): readonly EffectSetting[] {
  return effect.colours.fixed ? [...effect.settings, effect.colours.fixed] : effect.settings;
}

/** An effect's starting values: each setting's default, the colour choice, and its colour roles. */
export function defaultValues(effect: EffectEntry): Record<string, number | string> {
  const values: Record<string, number | string> = {};
  for (const setting of allSettings(effect)) values[setting.key] = setting.value;
  if (effect.colours.original) values.colour = effect.colour === "original" ? "image" : effect.colours.original.custom.value;
  for (const role of effect.colours.roles) values[role.key] = role.value;
  return values;
}

const HEX = /^#[0-9a-f]{6}$/i;

/**
 * A layer's values from anything (a link, a saved design, an older preset): every setting of its effect present and
 * valid. A number is held to its range, a choice must be one of its options, text is cut to its length in characters
 * and a colour must be #rrggbb ("" turns an optional one off). What doesn't fit takes the default.
 */
export function readValues(effect: EffectEntry, given: Readonly<Record<string, unknown>>): Record<string, number | string> {
  const values = defaultValues(effect);
  for (const setting of allSettings(effect)) {
    const v = given[setting.key];
    if (setting.type === "number") {
      if (typeof v === "number" && Number.isFinite(v)) values[setting.key] = Math.min(setting.max, Math.max(setting.min, v));
    } else if (setting.type === "choice") {
      if (typeof v === "string" && setting.options.some((o) => o.value === v)) values[setting.key] = v;
    } else if (typeof v === "string") values[setting.key] = [...v].slice(0, setting.maxLength).join("");
  }
  if (effect.colours.original && (given.colour === "image" || given.colour === effect.colours.original.custom.value)) values.colour = given.colour;
  for (const role of effect.colours.roles) {
    const v = given[role.key];
    if (typeof v === "string" && (HEX.test(v) || (role.optional && v === ""))) values[role.key] = v.toLowerCase();
  }
  if (effect.colours.palette && typeof given.pal === "string") {
    // a list of colours, as the effects draw it; anything else, "" included, is no palette: the effect takes the
    // picture's colours (paletteOf)
    const pal = paletteValue(given.pal) ?? (/^[a-z0-9-]{0,40}$/.test(given.pal) ? given.pal : null);
    if (pal !== null) values.pal = pal;
  }
  return values;
}

/** Whether a setting or colour shows for the values a layer has now (its `when`, from the effect table). */
export function isShown(when: ShowWhen | undefined, values: LayerValues): boolean {
  return (when ?? []).every((rule) => {
    const value = values[rule.key];
    if ("is" in rule) return rule.is.includes(String(value));
    if ("not" in rule) return !rule.not.includes(String(value));
    return Number(value) > rule.above;
  });
}

/** Whether the layer takes its colours from the picture (the effect's Original), rather than its own. */
export const usesPictureColours = (effect: EffectEntry, values: LayerValues) => Boolean(effect.colours.original) && values.colour === "image";

/** A new layer of an effect, at its defaults, over everything. */
export function newLayer(effectId: string, id = newId("l")): Layer {
  const effect = effectById(effectId) ?? EFFECTS[0];
  return { id, effect: effect.id, preset: null, palette: null, values: defaultValues(effect), tone: { ...effect.tone }, blend: "source-over", opacity: 1, mask: DEFAULT_MASK, hidden: false };
}

/**
 * A choice set on a layer. A kind brings its own defaults: choosing it puts the settings every kind brings back to
 * the effect's defaults, then sets the chosen kind's.
 */
export function setValue(layer: Layer, key: string, value: number | string): Layer {
  const effect = effectById(layer.effect);
  if (!effect) return layer;
  const setting = allSettings(effect).find((s) => s.key === key);
  const values: Record<string, number | string> = { ...layer.values, [key]: value };
  if (setting?.type === "choice" && setting.brings) {
    const base = defaultValues(effect);
    for (const brought of Object.values(setting.brings)) for (const k of Object.keys(brought)) values[k] = base[k];
    Object.assign(values, setting.brings[String(value)] ?? {});
  }
  return { ...layer, values };
}

/**
 * The same layer on another effect, at its defaults: its blend, opacity, mask and visibility stay. A preset's or a
 * palette's credit stays with its effect until the credit rules let it go (credits.ts).
 */
export function swapEffect(layer: Layer, effectId: string): Layer {
  const fresh = newLayer(effectId);
  const same = fresh.effect === layer.effect;
  return { ...layer, effect: fresh.effect, preset: same ? layer.preset : null, palette: same ? layer.palette : null, values: fresh.values, tone: fresh.tone };
}

/** The values that are a layer's colours: its roles, Custom or Original, its fixed palette and the palette it draws along. */
function colourKeys(effect: EffectEntry): string[] {
  const keys: string[] = effect.colours.roles.map((role) => role.key);
  if (effect.colours.original) keys.push("colour");
  if (effect.colours.fixed) keys.push(effect.colours.fixed.key);
  if (effect.colours.palette) keys.push("pal");
  return keys;
}

/** The preset after a work a layer came from, while the layer is still on its effect; else null. */
function layerPreset(layer: Layer): EffectPreset | null {
  const preset = presetById(layer.preset);
  return preset?.kind === "work" && preset.effect === layer.effect ? preset : null;
}

/**
 * What a layer starts from, and Reset puts back: a preset's settings and tone when it came from one, else its
 * effect's defaults.
 */
export function startingLook(layer: Layer): { values: LayerValues; tone: Tone } {
  const preset = layerPreset(layer);
  const look = preset ? presetLayer(preset) : newLayer(layer.effect);
  return { values: look.values, tone: look.tone };
}

/**
 * The layer back where it started (its blend, opacity and mask stay). A preset's layer goes back to the preset's
 * settings and tone and keeps the colours you gave it, as in his build; any other goes back to its effect's defaults.
 */
export function resetLayer(layer: Layer): Layer {
  const preset = layerPreset(layer);
  const effect = effectById(layer.effect);
  if (!preset || !effect) return swapEffect(layer, layer.effect);
  const look = startingLook(layer);
  const kept: Record<string, number | string> = {};
  for (const key of colourKeys(effect)) if (Object.hasOwn(layer.values, key)) kept[key] = layer.values[key];
  return { ...layer, values: { ...look.values, ...kept }, tone: look.tone };
}

/**
 * A layer made from a preset: the effect's defaults; a preset after a work then brings its values and tone, and its
 * credit. A house preset is its effect at its defaults, so its layer is the effect's own.
 */
export function presetLayer(preset: EffectPreset | { effect: string }, id?: string): Layer {
  const layer = newLayer(preset.effect, id);
  if (!("values" in preset)) return layer;
  return { ...layer, preset: preset.post, values: { ...layer.values, ...preset.values }, tone: { ...layer.tone, ...preset.tone } };
}

/**
 * How a layer goes on over others, as in his build: Multiply on light paper, so only its marks show and the layers
 * under it still do; Screen on dark paper, where Multiply would go near black; and Normal for an effect that keeps the
 * picture's colours, as it already works on the layers below it.
 */
export function overBlend(layer: Pick<Layer, "effect" | "values">): Blend {
  const effect = effectById(layer.effect);
  if (!effect || effect.ownColours) return "source-over";
  return lum(layerColours(effect, layer.values).paper) < 0.3 ? "screen" : "multiply";
}

/** A layer put on top of a stack: over others it takes its over-blend; the first is on the picture as itself. */
const onTop = (layers: readonly Layer[], layer: Layer): Layer => (layers.length ? { ...layer, blend: overBlend(layer) } : layer);

/**
 * The bottom layer is on the picture as itself: when a change puts another layer at the bottom (a move, a layer taken
 * out or put back), the new bottom goes to Normal and the old one, still there, takes its over-blend, as in his build.
 */
function floored(before: readonly Layer[], layers: readonly Layer[]): readonly Layer[] {
  const was = before[0];
  const now = layers[0];
  if (!now || now.id === was?.id) return layers;
  return layers.map((layer, at): Layer => {
    if (at === 0) return layer.blend === "source-over" ? layer : { ...layer, blend: "source-over" };
    return layer.id === was?.id ? { ...layer, blend: overBlend(layer) } : layer;
  });
}

/** Adds a layer on top (`id` names it); nothing when the stack is full. */
export function addLayer(design: Design, effectId: string, id?: string): { design: Design; layer: Layer | null } {
  if (design.layers.length >= MAX_LAYERS) return { design, layer: null };
  const layer = onTop(design.layers, newLayer(effectId, id));
  return { design: { ...design, layers: [...design.layers, layer] }, layer };
}

/** What a tile in the sidebar puts in the design: an effect at its defaults, or a preset after a work. */
export type LayerSource = { effect: string } | { preset: PresetId };

/**
 * Whether a tile holds a layer: an effect's tile, every layer on that effect (a preset is its effect with a work's
 * settings, so its layer counts); a preset's tile, only its own.
 */
export const heldBy = (layer: Layer, source: LayerSource) => ("preset" in source ? layer.preset === source.preset : layer.effect === source.effect);

/**
 * Adds a preset's layer on top (`layerId` names it); nothing when the stack is full or `presetId` names no preset after
 * a work.
 */
export function addPreset(design: Design, presetId: PresetId, layerId?: string): { design: Design; layer: Layer | null } {
  const preset = presetById(presetId);
  if (preset?.kind !== "work" || design.layers.length >= MAX_LAYERS) return { design, layer: null };
  // a preset carries no blend: it goes on as its effect would
  const layer = onTop(design.layers, presetLayer(preset, layerId));
  return { design: { ...design, layers: [...design.layers, layer] }, layer };
}

/** The design with a layer taken out; the bottom one gone, the next is on the picture as itself. */
export function removeLayer(design: Design, id: string): Design {
  const layers = design.layers.filter((layer) => layer.id !== id);
  return layers.length === design.layers.length ? design : { ...design, layers: floored(design.layers, layers) };
}

/**
 * A click on a tile in the sidebar: it takes out the layers the tile holds, when the design has any; else it adds
 * the tile's layer on top, named `id` (nothing when the stack is full).
 */
export function toggleSource(design: Design, source: LayerSource, id?: string): { design: Design; added: Layer | null; removed: readonly Layer[] } {
  const removed = design.layers.filter((layer) => heldBy(layer, source));
  if (removed.length) return { design: { ...design, layers: floored(design.layers, design.layers.filter((layer) => !removed.includes(layer))) }, added: null, removed };
  const { design: next, layer } = "preset" in source ? addPreset(design, source.preset, id) : addLayer(design, source.effect, id);
  return { design: next, added: layer, removed };
}

/** Another preset's look on a layer, for stepping through the presets: its place, blend, opacity, mask and visibility stay. */
export function swapPreset(layer: Layer, id: PresetId): Layer {
  const preset = presetById(id);
  if (preset?.kind !== "work") return layer;
  const look = presetLayer(preset);
  return { ...layer, effect: look.effect, preset: look.preset, palette: null, values: look.values, tone: look.tone };
}

/**
 * Moves a layer up (toward the top, +1) or down the stack; the list is bottom first. A layer moved to the bottom goes
 * to Normal, and the one it moved off the bottom takes its over-blend.
 */
export function moveLayer(design: Design, id: string, by: number): Design {
  const from = design.layers.findIndex((layer) => layer.id === id);
  const to = clamp(from + by, 0, design.layers.length - 1);
  if (from < 0 || from === to) return design;
  const layers = [...design.layers];
  const [layer] = layers.splice(from, 1);
  layers.splice(to, 0, layer);
  return { ...design, layers: floored(design.layers, layers) };
}

/**
 * A painted mask with a round brush laid on: cells within `radius` of (x, y) move toward `level`. The radius is a
 * fraction of the frame's long side and `aspect` is the frame's width over its height, so the brush stays round on a
 * frame of any shape although the grid is square.
 */
export function paintMask(paint: string, x: number, y: number, radius: number, level: number, hardness = 0.6, aspect = 1): string {
  const cells = paint.split("");
  dab(cells, x, y, radius, level, hardness, aspect);
  return cells.join("");
}

function dab(cells: string[], x: number, y: number, radius: number, level: number, hardness: number, aspect: number) {
  const cx = x * MASK_GRID;
  const cy = y * MASK_GRID;
  const rx = Math.max(0.5, radius * MASK_GRID * Math.max(1, 1 / aspect));
  const ry = Math.max(0.5, radius * MASK_GRID * Math.max(1, aspect));
  for (let row = Math.max(0, Math.floor(cy - ry)); row <= Math.min(MASK_GRID - 1, Math.ceil(cy + ry)); row++) {
    for (let col = Math.max(0, Math.floor(cx - rx)); col <= Math.min(MASK_GRID - 1, Math.ceil(cx + rx)); col++) {
      const d = Math.hypot((col + 0.5 - cx) / rx, (row + 0.5 - cy) / ry);
      if (d > 1) continue;
      const strength = d < hardness ? 1 : 1 - (d - hardness) / (1 - hardness);
      const at = row * MASK_GRID + col;
      const now = parseInt(cells[at], 16);
      const next = Math.round(now + (level - now) * strength);
      cells[at] = clamp(next, 0, MASK_LEVELS - 1).toString(16);
    }
  }
}

/** The most dabs one stroke lays: far more than a stroke across the frame needs at the smallest brush. */
const MAX_DABS = 512;

/**
 * A brush stroke on a painted mask, from one point of the frame to another (fractions of its width and height): the
 * round brush laid along the way every 0.4 of its radius, so a quick stroke leaves no gaps. A stroke that doesn't
 * move is one dab. The radius is a fraction of the frame's long side, and `aspect` its width over its height.
 */
export function paintStroke(paint: string, from: Point, to: Point, radius: number, level: number, aspect = 1): string {
  const cells = paint.split("");
  // the way's length in the radius's own unit, the frame's long side
  const length = Math.hypot((to.x - from.x) * Math.min(1, aspect), (to.y - from.y) * Math.min(1, 1 / aspect));
  const dabs = Math.min(MAX_DABS, Math.max(1, Math.ceil(length / Math.max(1e-3, radius * 0.4))));
  for (let i = 1; i <= dabs; i++) {
    const t = from.x === to.x && from.y === to.y ? 1 : i / dabs;
    dab(cells, from.x + (to.x - from.x) * t, from.y + (to.y - from.y) * t, radius, level, 0.6, aspect);
  }
  return cells.join("");
}

const TEXT_DEFAULTS: Omit<TextBlock, "id" | "y"> = {
  text: "Your words",
  font: "grotesk",
  weight: 600,
  size: 0.1,
  spacing: -0.02,
  line: 1.05,
  align: "center",
  rotate: 0,
  opacity: 1,
  colour: "#ffffff",
  x: 0.5,
  width: 0.8,
  placement: "over",
  ...LOOK_DEFAULTS,
};

/** Where a new text block goes: under the ones already there. */
export const newTextY = (design: Design) => [0.5, 0.72, 0.28, 0.86][design.texts.length % 4];

/** A new block's colour on a picture this light (0 to 1) under it: dark type on a light picture, white on a dark one, as in his build. */
export const textColourOn = (light: number) => (light > 0.5 ? "#111111" : "#ffffff");

/** A new text block, placed under the ones already there; dark when the picture under it is light (`light`, 0 to 1), else white. */
export function newText(design: Design, light?: number): TextBlock {
  return { ...TEXT_DEFAULTS, colour: light === undefined ? TEXT_DEFAULTS.colour : textColourOn(light), id: newId("t"), y: newTextY(design) };
}

export function addText(design: Design, light?: number): { design: Design; text: TextBlock | null } {
  if (design.texts.length >= MAX_TEXTS) return { design, text: null };
  const text = newText(design, light);
  return { design: { ...design, texts: [...design.texts, text] }, text };
}

/** The design with one text block changed, in bounds; the same design when there's no such block or the change makes none. */
export function updateText(design: Design, id: string, patch: Partial<TextBlock>): Design {
  const at = design.texts.findIndex((text) => text.id === id);
  if (at < 0) return design;
  const next = clampText({ ...design.texts[at], ...patch });
  if (sameData(next, design.texts[at])) return design;
  const texts = [...design.texts];
  texts[at] = next;
  return { ...design, texts };
}

/** How much of a string cleanWords looks at: enough for 200 characters after anything cleaning drops. */
const LOOK_AT = MAX_TEXT_LENGTH * 8;
// C0 and C1 controls but the line break; characters that reorder what is shown (embeddings, overrides, isolates);
// and halves of a character whose other half is missing
const DROPPED = /[\u0000-\u0009\u000b-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]|[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/g;

/**
 * A block's words as the stage draws them: line breaks as \n, tabs as spaces, nothing that controls or reorders what
 * is shown, at most 200 characters. Text is user content (see text/words.ts).
 */
export function cleanWords(text: string): string {
  const cleaned = text.slice(0, LOOK_AT).replace(/\r\n?/g, "\n").replace(/\t/g, " ").replace(DROPPED, "");
  return [...cleaned].slice(0, MAX_TEXT_LENGTH).join("");
}

/** An angle in degrees as the Rotation slider shows it, from just over -180 to 180. */
const angle = (degrees: number) => {
  const turned = ((degrees % 360) + 360) % 360;
  return (turned > 180 ? turned - 360 : turned) + 0; // + 0: no -0
};

/** A text block's fields in bounds: its words cleaned and at most 200 characters, its weight one the font has. */
export function clampText(text: TextBlock): TextBlock {
  const font = fontById(text.font) ?? FONTS[0];
  return {
    ...text,
    ...readLook(text),
    text: cleanWords(text.text),
    font: font.id,
    weight: snapWeight(font, text.weight),
    size: clamp(text.size, 0.02, 0.6),
    spacing: clamp(text.spacing, -0.1, 0.5),
    line: clamp(text.line, 0.7, 2),
    rotate: angle(text.rotate),
    opacity: clamp(text.opacity, 0, 1),
    x: clamp(text.x, 0, 1),
    y: clamp(text.y, 0, 1),
    width: clamp(text.width, 0.08, 1),
  };
}

export const removeText = (design: Design, id: string): Design => ({ ...design, texts: design.texts.filter((text) => text.id !== id) });

/** Items taken out of a list, put back at their places (or the nearest there is) around what changed since. */
function putBack<T extends { id: string }>(list: readonly T[], removed: readonly { item: T; at: number }[], max: number): readonly T[] {
  let next = list;
  for (const { item, at } of [...removed].sort((a, b) => a.at - b.at)) {
    // one back already, or with no room for it, stays out
    if (next.length >= max || next.some((x) => x.id === item.id)) continue;
    next = [...next.slice(0, at), item, ...next.slice(at)];
  }
  return next;
}

/**
 * Layers taken out put back (Undo in a "Removed …" message), each at its place in the stack (bottom first), keeping
 * every change made since; the same design when none of them fits back.
 */
export function restoreLayers(design: Design, removed: readonly { layer: Layer; at: number }[]): Design {
  const layers = putBack(design.layers, removed.map(({ layer, at }) => ({ item: layer, at })), MAX_LAYERS);
  return layers === design.layers ? design : { ...design, layers: floored(design.layers, layers) };
}

/** A text block taken out put back at its place (Undo in "Deleted the text block"), keeping every change made since. */
export function restoreText(design: Design, text: TextBlock, at: number): Design {
  const texts = putBack(design.texts, [{ item: text, at }], MAX_TEXTS);
  return texts === design.texts ? design : { ...design, texts };
}

/**
 * The framing within the bounds of every frame: a zoom from 1 to 4, the picture's centre at most half the picture off
 * the frame's. How far it can really move depends on the frame's shape and the picture's; the stage fits it to
 * those where it draws (stage.ts, fitFraming), so a framing set in one frame comes back when that frame does.
 */
export function clampFraming(framing: Framing): Framing {
  // + 0: no -0
  return { zoom: clamp(framing.zoom, 1, MAX_ZOOM), x: clamp(framing.x, -0.5, 0.5) + 0, y: clamp(framing.y, -0.5, 0.5) + 0 };
}

/** The design a first visit opens on: the opening picture with Halftone, one of the house presets. */
export function initialDesign(): Design {
  const opening = libraryImage(OPENING_IMAGE)!;
  return {
    picture: { kind: "library", id: opening.id },
    frame: "fill",
    framing: CENTRED,
    // a fixed id: the server and the browser draw the same first page
    layers: [{ ...presetLayer({ effect: "halftone" }), id: "l-opening" }],
    texts: [],
  };
}

/** A choice setting's label for its value now. */
export const optionLabel = (setting: ChoiceSetting, value: number | string | undefined) => setting.options.find((o) => o.value === String(value))?.label ?? String(value ?? "");
