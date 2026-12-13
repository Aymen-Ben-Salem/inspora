import { BLENDS, type Design, type Frame, FRAMES, type Layer, MASK_GRID, MASK_KINDS, type Mask, MAX_LAYERS, SPLITS, type ToneBand, CENTRED, DEFAULT_MASK, clampFraming, readValues } from "./design";
import { libraryImage } from "./library";
import { poolPalette } from "../color/palette-pool";
import { settleCredits } from "./credits";
import { presetById } from "./presets";
import { ID, isObject, num } from "./read";
import { effectById } from "./table";
import { readTexts } from "./text/words";

// A design this browser kept as JSON before designs became codes (code/link.ts): the old draft, and the mockup's saved
// designs as they move into the account. Read strictly: anything unknown, out of bounds or of the wrong type is
// dropped or put back to its default.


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
  const values = readValues(effect, isObject(value.values) ? value.values : {});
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
    // a palette of the pool its colours were taken from (settled against its colours in readDesign)
    palette: typeof value.palette === "string" && poolPalette(value.palette) ? value.palette : null,
    values,
    tone,
    blend: BLENDS.some((b) => b.id === value.blend) ? (value.blend as Layer["blend"]) : "source-over",
    opacity: num(value.opacity, 0, 1, 1),
    mask: readMask(value.mask),
    hidden: value.hidden === true,
  };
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
  // each layer's id once, as text blocks' are (readTexts): the editor finds a layer by its id
  const taken = new Set<string>();
  const layers = value.layers
    .slice(0, MAX_LAYERS)
    .map(readLayer)
    .filter((l): l is Layer => l !== null)
    .map((layer) => {
      let id = layer.id;
      while (taken.has(id)) id = `${id}x`;
      taken.add(id);
      return id === layer.id ? layer : { ...layer, id };
    });
  // Before mockup round 4 a design named one preset for all its layers: it goes to the first layer on its effect.
  const old = typeof origin.preset === "string" ? presetById(origin.preset) : null;
  if (old?.kind === "work" && !layers.some((l) => l.preset !== null)) {
    const at = layers.findIndex((l) => l.effect === old.effect);
    if (at >= 0) layers[at] = { ...layers[at], preset: old.post };
  }
  // Before ticket 13 a design named one palette for all its layers: it goes to each layer whose colours are all its own.
  const palette = typeof origin.palette === "string" ? poolPalette(origin.palette) : undefined;
  if (palette && !layers.some((l) => l.palette !== null)) layers.forEach((layer, i) => (layers[i] = { ...layer, palette: palette.post }));
  return settleCredits({
    picture: ref,
    frame: typeof value.frame === "string" && FRAME_IDS.includes(value.frame) ? (value.frame as Frame) : "fill",
    framing: clampFraming({ x: num(framing.x, -1, 1, 0), y: num(framing.y, -1, 1, 0), zoom: num(framing.zoom, 1, 4, CENTRED.zoom) }),
    layers,
    texts: readTexts(value.texts),
  });
}
