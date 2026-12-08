import { BLENDS, type Design, type Frame, FRAMES, type Layer, MASK_GRID, MASK_KINDS, type Mask, MAX_LAYERS, MAX_TEXTS, SPLITS, type TextBlock, type ToneBand, CENTRED, DEFAULT_MASK, allSettings, clampFraming, clampText, defaultValues } from "./design";
import { libraryImage } from "./library";
import { presetById } from "./presets";
import { effectById } from "./table";
import { fontById } from "./text/fonts";

// A design kept in this browser (the working design, saved designs in the mockup) is read back as strictly as a link
// will be: anything unknown, out of bounds or of the wrong type is dropped or put back to its default. Ticket 17
// replaces this with the versioned link codec.

type Unknown = Record<string, unknown>;
const isObject = (value: unknown): value is Unknown => typeof value === "object" && value !== null && !Array.isArray(value);
const num = (value: unknown, min: number, max: number, fallback: number) => (typeof value === "number" && Number.isFinite(value) ? Math.min(max, Math.max(min, value)) : fallback);
const HEX = /^#[0-9a-f]{6}$/i;
const ID = /^[a-z0-9-]{1,40}$/i;

function readMask(value: unknown): Mask {
  if (!isObject(value)) return DEFAULT_MASK;
  const kind = MASK_KINDS.some((k) => k.id === value.kind) ? (value.kind as Mask["kind"]) : "none";
  const fade = isObject(value.fade) ? value.fade : {};
  const spot = isObject(value.spot) ? value.spot : {};
  const tone = isObject(value.tone) ? value.tone : {};
  const d = DEFAULT_MASK;
  return {
    kind,
    invert: value.invert === true,
    fade: { angle: num(fade.angle, 0, 360, d.fade.angle), at: num(fade.at, 0, 1, d.fade.at), soft: num(fade.soft, 0, 1, d.fade.soft) },
    spot: { x: num(spot.x, 0, 1, d.spot.x), y: num(spot.y, 0, 1, d.spot.y), r: num(spot.r, 0.02, 1, d.spot.r), soft: num(spot.soft, 0, 1, d.spot.soft) },
    paint: typeof value.paint === "string" && value.paint.length === MASK_GRID * MASK_GRID && /^[0-9a-f]+$/.test(value.paint) ? value.paint : d.paint,
    tone: { band: (["shadows", "mids", "highlights"] as const).includes(tone.band as ToneBand) ? (tone.band as ToneBand) : d.tone.band, w: num(tone.w, 0.05, 1, d.tone.w), soft: num(tone.soft, 0, 1, d.tone.soft) },
  };
}

function readLayer(value: unknown, index: number): Layer | null {
  if (!isObject(value) || typeof value.effect !== "string") return null;
  const effect = effectById(value.effect);
  if (!effect) return null;
  const given = isObject(value.values) ? value.values : {};
  const values = defaultValues(effect);
  for (const setting of allSettings(effect)) {
    const v = given[setting.key];
    if (setting.type === "number") values[setting.key] = num(v, setting.min, setting.max, setting.value);
    else if (setting.type === "choice") values[setting.key] = typeof v === "string" && setting.options.some((o) => o.value === v) ? v : setting.value;
    else values[setting.key] = typeof v === "string" ? [...v].slice(0, setting.maxLength).join("") : setting.value;
  }
  if (effect.colours.original && (given.colour === "image" || given.colour === effect.colours.original.custom.value)) values.colour = given.colour;
  for (const role of effect.colours.roles) {
    const v = given[role.key];
    if (typeof v === "string" && (HEX.test(v) || (role.optional && v === ""))) values[role.key] = v.toLowerCase();
  }
  if (effect.colours.palette && typeof given.pal === "string" && /^[a-z0-9-]{0,40}$/.test(given.pal)) values.pal = given.pal;
  const t = isObject(value.tone) ? value.tone : {};
  const tone = {
    contrast: num(t.contrast, 0.5, 2, effect.tone.contrast),
    light: num(t.light, -0.5, 0.5, effect.tone.light),
    grain: num(t.grain, 0, 1, effect.tone.grain),
    glow: num(t.glow, 0, 1, effect.tone.glow),
    chroma: num(t.chroma, 0, 1, effect.tone.chroma),
    vignette: num(t.vignette, 0, 1, effect.tone.vignette),
    invert: t.invert === true,
  };
  // a preset after a work, on the effect it is made with
  const preset = typeof value.preset === "string" ? presetById(value.preset) : null;
  return {
    id: typeof value.id === "string" && /^[a-z0-9-]{1,40}$/.test(value.id) ? value.id : `l${index}`,
    effect: effect.id,
    preset: preset?.kind === "work" && preset.effect === effect.id ? preset.post : null,
    values,
    tone,
    blend: BLENDS.some((b) => b.id === value.blend) ? (value.blend as Layer["blend"]) : "source-over",
    opacity: num(value.opacity, 0, 1, 1),
    mask: readMask(value.mask),
    hidden: value.hidden === true,
  };
}

function readText(value: unknown, index: number): TextBlock | null {
  if (!isObject(value) || typeof value.text !== "string") return null;
  const font = typeof value.font === "string" && fontById(value.font) ? value.font : "grotesk";
  return clampText({
    id: typeof value.id === "string" && /^[a-z0-9-]{1,40}$/.test(value.id) ? value.id : `t${index}`,
    text: value.text,
    font,
    weight: num(value.weight, 100, 1000, 400),
    size: num(value.size, 0.02, 0.6, 0.1),
    spacing: num(value.spacing, -0.1, 0.5, 0),
    line: num(value.line, 0.7, 2, 1.1),
    align: value.align === "left" || value.align === "right" ? value.align : "center",
    rotate: num(value.rotate, -180, 180, 0),
    opacity: num(value.opacity, 0, 1, 1),
    colour: typeof value.colour === "string" && HEX.test(value.colour) ? value.colour.toLowerCase() : "#ffffff",
    x: num(value.x, 0, 1, 0.5),
    y: num(value.y, 0, 1, 0.5),
    width: num(value.width, 0.08, 1, 0.8),
    placement: value.placement === "in" || value.placement === "inside" ? value.placement : "over",
  });
}

const FRAME_IDS: readonly string[] = [...FRAMES.map((f) => f.id), ...SPLITS.map((s) => s.id)];

/** A design read back from this browser, or null when it isn't one. `ownImages` are the ids of your images still here. */
export function readDesign(value: unknown, ownImages: readonly string[] = []): Design | null {
  if (!isObject(value) || !Array.isArray(value.layers) || !Array.isArray(value.texts)) return null;
  const picture = isObject(value.picture) ? value.picture : {};
  const ref: Design["picture"] | null =
    picture.kind === "library" && typeof picture.id === "string" && libraryImage(picture.id)
      ? { kind: "library", id: picture.id }
      : picture.kind === "own" && typeof picture.id === "string" && ID.test(picture.id) && ownImages.includes(picture.id)
        ? { kind: "own", id: picture.id }
        : null;
  if (!ref) return null;
  const framing = isObject(value.framing) ? value.framing : {};
  const origin = isObject(value.origin) ? value.origin : {};
  const layers = value.layers.slice(0, MAX_LAYERS).map(readLayer).filter((l): l is Layer => l !== null);
  // Before mockup round 4 a design named one preset for all its layers: it goes to the first layer on its effect.
  const old = typeof origin.preset === "string" ? presetById(origin.preset) : null;
  if (old?.kind === "work" && !layers.some((l) => l.preset !== null)) {
    const at = layers.findIndex((l) => l.effect === old.effect);
    if (at >= 0) layers[at] = { ...layers[at], preset: old.post };
  }
  return {
    picture: ref,
    frame: typeof value.frame === "string" && FRAME_IDS.includes(value.frame) ? (value.frame as Frame) : "fill",
    framing: clampFraming({ x: num(framing.x, -1, 1, 0), y: num(framing.y, -1, 1, 0), zoom: num(framing.zoom, 1, 4, CENTRED.zoom) }),
    layers,
    texts: value.texts.slice(0, MAX_TEXTS).map(readText).filter((t): t is TextBlock => t !== null),
    origin: { palette: typeof origin.palette === "string" && /^[a-z0-9-]{1,120}$/.test(origin.palette) ? origin.palette : null },
  };
}
