import { createHash } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import { PALETTE_CODES } from "../../color/palette-codes";
import { PALETTE_POOL } from "../../color/palette-pool";
import { fromBase64Url, toBase64Url } from "../../code/base64url";
import { designCredits } from "../credits";
import { type Design, type Layer, BLENDS, CENTRED, DEFAULT_MASK, FRAMES, MASK_KINDS, SPLITS, allSettings, initialDesign, newLayer, newText, paintMask, presetLayer, setValue } from "../design";
import { LIBRARY, OPENING_IMAGE } from "../library";
import { WORK_PRESETS } from "../presets";
import { EFFECTS, effectById } from "../table";
import { FONTS, weightsOf } from "../text/fonts";
import { type CodeDesign, CODE_VERSION, MAX_CODE_LENGTH, decodeDesign, encodeDesign } from "./link";
import { ALIGN_CODES, BAND_CODES, BLEND_CODES, EFFECT_CODES, FONT_CODES, FRAME_CODES, LIBRARY_CODES, MASK_CODES, PLACEMENT_CODES, PRESET_CODES } from "./tables";

// A library picture taken out of the library, for the test of a link that names one.
const dropped = vi.hoisted(() => ({ id: null as string | null }));
vi.mock("../library", async (original) => {
  const library = await original<typeof import("../library")>();
  return { ...library, libraryImage: (id: string) => (id === dropped.id ? undefined : library.libraryImage(id)) };
});

// The code a link, a saved design and a short link carry: every field comes back as it went, anything out of its
// bounds, cut short or too long is no design at all, and nothing about your own picture is ever in it.

const works = Object.fromEntries(WORK_PRESETS.map((p) => [p.post, { title: p.post, creator: { name: p.post, username: p.post } }])) as never;

/** The design as a code gives it back: ids by position, as the decoder names them. */
const asDecoded = (design: Design | CodeDesign): CodeDesign => ({
  ...design,
  layers: design.layers.map((layer, i) => ({ ...layer, id: `l${i}` })),
  texts: design.texts.map((text, i) => ({ ...text, id: `t${i}` })),
});

const roundTrip = (design: Design | CodeDesign) => decodeDesign(encodeDesign(design));

/** A layer with every field away from its defaults. */
function busyLayer(effectId: string, i: number): Layer {
  let layer = newLayer(effectId);
  const effect = effectById(effectId)!;
  for (const setting of effect.settings) {
    if (setting.type === "number") layer = setValue(layer, setting.key, setting.max);
    else if (setting.type === "choice") layer = setValue(layer, setting.key, setting.options.at(-1)!.value);
    else layer = setValue(layer, setting.key, "Wörds ✓".slice(0, setting.maxLength));
  }
  const values = { ...layer.values };
  for (const role of effect.colours.roles) values[role.key] = "#12abef";
  if (effect.colours.palette) values.pal = "#112233,#445566,#778899";
  return {
    ...layer,
    values,
    tone: { contrast: 1.7, light: -0.25, grain: 0.33, glow: 0.4, chroma: 0.5, vignette: 0.66, invert: i % 2 === 0 },
    blend: BLENDS[i + 1].id,
    opacity: 0.45,
    hidden: i === 3,
    mask: {
      kind: MASK_KINDS[i + 1].id,
      invert: true,
      fade: { angle: 270, at: 0.2, soft: 0.8 },
      spot: { x: 0.1, y: 0.9, r: 0.6, soft: 0.05 },
      paint: paintMask(paintMask(DEFAULT_MASK.paint, 0.3, 0.4, 0.2, 15), 0.7, 0.6, 0.1, 6),
      tone: { band: "highlights", w: 0.9, soft: 0.1 },
    },
  };
}

function busyDesign(): Design {
  const base = initialDesign();
  const texts = [0, 1, 2, 3].map((i) => ({
    ...newText(base),
    id: `t${i}`,
    text: ["Hello\nworld", "ÉTÉ — naïve 🎨", "مرحبا", "x"][i],
    font: FONTS[i * 10].id,
    weight: weightsOf(FONTS[i * 10]).at(-1)!,
    size: 0.3,
    spacing: 0.12,
    line: 1.5,
    align: ALIGN_CODES[i % 3],
    rotate: -45.5,
    opacity: 0.7,
    colour: "#a1b2c3",
    x: 0.25,
    y: 0.75,
    width: 0.5,
    placement: PLACEMENT_CODES[i % 3],
    upper: true,
    shadow: { on: true, x: -0.2, y: 0.3, blur: 0.4, colour: "#010203", opacity: 0.6 },
    glow: { on: i > 1, size: 0.7, strength: 0.2, colour: "#fefdfc" },
    outline: { on: true, width: 0.15, colour: "#0f0f0f" },
    background: { on: i === 3, padding: 0.9, radius: 0.5, colour: "#abcdef", opacity: 0.25 },
  }));
  return {
    picture: { kind: "library", id: LIBRARY[200].id },
    frame: "x3",
    framing: { x: 0.12, y: -0.3, zoom: 2.75 },
    layers: ["halftone", "dither", "ascii", "riso"].map(busyLayer),
    texts,
  };
}

describe("the Image Effects code", () => {
  it("round-trips every field of a design", () => {
    const design = busyDesign();
    const decoded = roundTrip(design);
    expect(decoded).toEqual(asDecoded(design));
    expect(encodeDesign(decoded!)).toBe(encodeDesign(design));
  });

  it("round-trips the opening design and an empty one", () => {
    expect(roundTrip(initialDesign())).toEqual(asDecoded(initialDesign()));
    const empty: Design = { ...initialDesign(), layers: [], texts: [] };
    expect(roundTrip(empty)).toEqual(empty);
  });

  it("round-trips every effect at its defaults, and every kind of every effect", () => {
    for (const effect of EFFECTS) {
      const design: Design = { ...initialDesign(), layers: [newLayer(effect.id, "l0")] };
      expect(roundTrip(design), effect.id).toEqual(design);
      for (const setting of effect.settings) {
        if (setting.type !== "choice") continue;
        for (const option of setting.options) {
          const kind: Design = { ...design, layers: [setValue(design.layers[0], setting.key, option.value)] };
          expect(roundTrip(kind), `${effect.id} ${setting.key}=${option.value}`).toEqual(kind);
        }
      }
    }
  });

  it("keeps every preset after a work exactly, so its credit stays After", () => {
    for (const preset of WORK_PRESETS) {
      const design: Design = { ...initialDesign(), layers: [presetLayer(preset, "l0")] };
      const decoded = roundTrip(design)!;
      expect(decoded, preset.post).toEqual(design);
      expect(designCredits(decoded, works).map((c) => c.kind), preset.post).toEqual(["After"]);
    }
  });

  it("keeps a palette's credit while the colours are still the palette's", () => {
    const palette = PALETTE_POOL[3];
    const layer = { ...newLayer("duotone", "l0"), palette: palette.post, values: { ...newLayer("duotone").values, ink: palette.colours[0].toLowerCase(), paper: palette.colours[1].toLowerCase() } };
    const design: Design = { ...initialDesign(), layers: [layer] };
    expect(roundTrip(design)?.layers[0].palette).toBe(palette.post);
  });

  it("names every library picture, frame and font weight", () => {
    for (const image of LIBRARY) expect(roundTrip({ ...initialDesign(), picture: { kind: "library", id: image.id } })?.picture).toEqual({ kind: "library", id: image.id });
    for (const frame of [...FRAMES, ...SPLITS]) expect(roundTrip({ ...initialDesign(), frame: frame.id })?.frame).toBe(frame.id);
    for (const font of FONTS) {
      for (const weight of weightsOf(font)) {
        const base = initialDesign();
        const design: Design = { ...base, texts: [{ ...newText(base), id: "t0", font: font.id, weight }] };
        expect(roundTrip(design), `${font.id} ${weight}`).toEqual(asDecoded(design));
      }
    }
  });

  it("brings a dragged number to four places, and keeps it there", () => {
    const base = initialDesign();
    const design: Design = { ...base, framing: { x: 0.123456789, y: -0.0000123, zoom: 1.33333333 } };
    const decoded = roundTrip(design)!;
    expect(decoded.framing).toEqual({ x: 0.1235, y: 0, zoom: 1.3333 });
    expect(roundTrip(decoded)).toEqual(decoded);
  });

  it("brings values out of their bounds into them", () => {
    const base = initialDesign();
    const design: Design = { ...base, framing: { x: 9, y: -9, zoom: 99 }, layers: [{ ...base.layers[0], opacity: 7, tone: { ...base.layers[0].tone, contrast: -3 } }] };
    const decoded = roundTrip(design)!;
    expect(decoded.framing).toEqual({ x: 0.5, y: -0.5, zoom: 4 });
    expect(decoded.layers[0].opacity).toBe(1);
    expect(decoded.layers[0].tone.contrast).toBe(0.5);
  });

  it("keeps a code of the heaviest design under its limit", () => {
    let noise = 7;
    const random = () => ((noise = (noise * 1103515245 + 12345) % 2 ** 31) / 2 ** 31);
    const heavy = busyDesign();
    const paint = Array.from({ length: 64 * 64 }, () => Math.floor(random() * 16).toString(16)).join("");
    const design: Design = {
      ...heavy,
      layers: heavy.layers.map((layer) => ({ ...layer, mask: { ...layer.mask, paint } })),
      texts: heavy.texts.map((text) => ({ ...text, text: "🎨".repeat(200) })),
    };
    const code = encodeDesign(design);
    expect(code.length).toBeLessThan(MAX_CODE_LENGTH);
    expect(decodeDesign(code)).toEqual(asDecoded(design));
  });
});

describe("a design on your own picture", () => {
  const onOwn = (id: string, framing = { x: 0.2, y: -0.1, zoom: 2 }): Design => ({ ...busyDesign(), picture: { kind: "own", id }, framing });

  it("carries no trace of the picture: the same code whatever the picture and its framing", () => {
    const a = encodeDesign(onOwn("own-1a2b3c"));
    const b = encodeDesign(onOwn("own-ffffff", { x: -0.4, y: 0.3, zoom: 3.5 }));
    expect(a).toBe(b);
    const decoded = decodeDesign(a)!;
    expect(decoded.picture).toEqual({ kind: "own" });
    expect(decoded.framing).toEqual({ x: 0, y: 0, zoom: 1 });
    expect(JSON.stringify(decoded)).not.toContain("1a2b3c");
  });

  it("differs from the same design on a library picture only in the picture and framing", () => {
    const own = decodeDesign(encodeDesign(onOwn("own-1")))!;
    const library = decodeDesign(encodeDesign(busyDesign()))!;
    expect({ ...own, picture: null, framing: null }).toEqual({ ...library, picture: null, framing: null });
  });
});

describe("a code that isn't a design", () => {
  const code = encodeDesign(busyDesign());
  const bytes = fromBase64Url(code)!;
  const withBytes = (change: (b: number[]) => void) => {
    const copy = [...bytes];
    change(copy);
    return toBase64Url(copy);
  };

  it("is refused when it isn't text, is empty, is too long or isn't base64url", () => {
    for (const value of [undefined, null, 5, {}, "", "!!!!", "abc=", `${code}A`.repeat(1), "A".repeat(MAX_CODE_LENGTH + 1)]) expect(decodeDesign(value)).toBeNull();
  });

  it("is refused at every length short of the whole", () => {
    for (let n = 1; n < bytes.length; n++) expect(decodeDesign(toBase64Url(bytes.slice(0, n))), `${n} bytes`).toBeNull();
  });

  it("is refused with anything after the design", () => {
    for (const extra of [0, 1, 255]) expect(decodeDesign(toBase64Url([...bytes, extra]))).toBeNull();
  });

  it("is refused in a version this one doesn't know", () => {
    expect(bytes[0]).toBe(CODE_VERSION);
    for (const version of [0, 2, 255]) expect(decodeDesign(withBytes((b) => (b[0] = version)))).toBeNull();
  });

  it("is refused with a field out of its bounds", () => {
    // flags, picture, frame, then the zoom's first byte (a varint, here its longest form) and the layer count
    expect(decodeDesign(withBytes((b) => (b[1] = 2)))).toBeNull();
    expect(decodeDesign(withBytes((b) => ([b[2], b[3]] = [255, 255])))).toBeNull();
    expect(decodeDesign(withBytes((b) => (b[4] = FRAME_CODES.length)))).toBeNull();
    const plain = fromBase64Url(encodeDesign({ ...initialDesign(), layers: [], texts: [] }))!;
    // version, flags, picture (2), frame, zoom (1: none over 1), x and y (2 each: 0.5 over -0.5), layers, texts
    expect(plain.length).toBe(12);
    expect(decodeDesign(toBase64Url([...plain.slice(0, 10), 5, 0]))).toBeNull();
    expect(decodeDesign(toBase64Url([...plain.slice(0, 10), 0, 5]))).toBeNull();
    // a number past its field's highest value: a zoom of 4.0001, 30,001 ten-thousandths over 1
    expect(decodeDesign(toBase64Url([...plain.slice(0, 5), 0xb0, 0xea, 0x01, ...plain.slice(6)]))).not.toBeNull();
    expect(decodeDesign(toBase64Url([...plain.slice(0, 5), 0xb1, 0xea, 0x01, ...plain.slice(6)]))).toBeNull();
    // a varint in a longer form than it needs
    expect(decodeDesign(toBase64Url([...plain.slice(0, 5), 0x80, 0x00, ...plain.slice(6)]))).toBeNull();
  });

  it("is refused with a preset or a palette past its table", () => {
    // the layer's effect, its flags, then the preset (a byte) and the palette (16 bits), each only with its flag
    const presetAt = 13;
    const preset = WORK_PRESETS[0];
    const withPreset = fromBase64Url(encodeDesign({ ...initialDesign(), layers: [presetLayer(preset, "l0")], texts: [] }))!;
    expect(withPreset[presetAt]).toBe((PRESET_CODES as readonly string[]).indexOf(preset.post));
    const presetAs = (code: number) => decodeDesign(toBase64Url(withPreset.map((b, i) => (i === presetAt ? code : b))));
    expect(presetAs(PRESET_CODES.length)).toBeNull();
    expect(presetAs(255)).toBeNull();
    // the last code in the table reads (a preset made with another effect loses only its credit)
    expect(presetAs(PRESET_CODES.length - 1)).not.toBeNull();
    const palette = PALETTE_POOL[3];
    const layer = { ...newLayer("duotone", "l0"), palette: palette.post };
    const withPalette = fromBase64Url(encodeDesign({ ...initialDesign(), layers: [layer], texts: [] }))!;
    const paletteAs = (code: number) => decodeDesign(toBase64Url(withPalette.map((b, i) => (i === presetAt ? code >> 8 : i === presetAt + 1 ? code & 255 : b))));
    expect(((withPalette[presetAt] << 8) | withPalette[presetAt + 1])).toBe((PALETTE_CODES as readonly string[]).indexOf(palette.post));
    expect(paletteAs(PALETTE_CODES.length)).toBeNull();
    expect(paletteAs(65535)).toBeNull();
    expect(paletteAs(PALETTE_CODES.length - 1)).not.toBeNull();
  });

  it("is refused with an effect, a font or a setting it can't name", () => {
    const one = { ...initialDesign(), layers: [newLayer("halftone", "l0")], texts: [] };
    const layerBytes = fromBase64Url(encodeDesign(one))!;
    const effectAt = 11; // after the header and the layer count
    expect(layerBytes[effectAt]).toBe(EFFECT_CODES.indexOf("halftone"));
    expect(decodeDesign(toBase64Url(layerBytes.map((b, i) => (i === effectAt ? EFFECT_CODES.length : b))))).toBeNull();
    // a setting's key changed to one the effect doesn't have, of the same length
    const key = [...new TextEncoder().encode("detail")];
    const at = layerBytes.findIndex((_, i) => key.every((k, j) => layerBytes[i + j] === k));
    expect(at).toBeGreaterThan(0);
    const unknown = [...layerBytes];
    unknown.splice(at, key.length, ...new TextEncoder().encode("deTail"));
    expect(decodeDesign(toBase64Url(unknown))).toBeNull();
    // the same key twice
    const twice = [...layerBytes];
    const shape = [...new TextEncoder().encode("shape")];
    const shapeAt = twice.findIndex((_, i) => shape.every((k, j) => twice[i + j] === k));
    expect(shapeAt).toBeGreaterThan(0);
    twice.splice(shapeAt, shape.length, ...key.slice(0, 5));
    expect(decodeDesign(toBase64Url(twice))).toBeNull();

    const texted = { ...initialDesign(), layers: [], texts: [{ ...newText(initialDesign()), id: "t0", text: "Hi" }] };
    const textBytes = fromBase64Url(encodeDesign(texted))!;
    const fontAt = 15; // after the header, no layers, the text count, the words' length and "Hi"
    expect(textBytes[fontAt]).toBe((FONT_CODES as readonly string[]).indexOf(texted.texts[0].font));
    expect(decodeDesign(toBase64Url(textBytes.map((b, i) => (i === fontAt ? FONT_CODES.length : b))))).toBeNull();
    // a weight the font doesn't have
    expect(decodeDesign(toBase64Url(textBytes.map((b, i) => (i === fontAt + 2 ? b + 1 : b))))).toBeNull();
  });

  it("is refused with words a person can't have typed, or that aren't UTF-8", () => {
    const texted = (text: string) => fromBase64Url(encodeDesign({ ...initialDesign(), layers: [], texts: [{ ...newText(initialDesign()), id: "t0", text }] }))!;
    const ok = texted("ab");
    expect(decodeDesign(toBase64Url(ok))).not.toBeNull();
    // the words' bytes swapped for a control character, a right-to-left override's first byte and a lone byte
    for (const swap of [[0x07, 0x62], [0xe2, 0x62], [0xff, 0x62]]) expect(decodeDesign(toBase64Url([...ok.slice(0, 13), ...swap, ...ok.slice(15)]))).toBeNull();
  });

  it("is refused with a painted mask of the wrong size", () => {
    const layer = { ...newLayer("halftone", "l0"), mask: { ...DEFAULT_MASK, kind: "paint" as const, paint: paintMask(DEFAULT_MASK.paint, 0.5, 0.5, 0.2, 15) } };
    const painted = fromBase64Url(encodeDesign({ ...initialDesign(), layers: [layer], texts: [] }))!;
    expect(decodeDesign(toBase64Url(painted))?.layers[0].mask.paint).toBe(layer.mask.paint);
    // the last run, one cell longer and one cell shorter (its length is the byte before the texts' count)
    const lastRun = painted.length - 2;
    expect(decodeDesign(toBase64Url(painted.map((b, i) => (i === lastRun ? b + 1 : b))))).toBeNull();
    expect(decodeDesign(toBase64Url(painted.map((b, i) => (i === lastRun ? b - 1 : b))))).toBeNull();
  });

  it("opens a design whose library picture was taken out on the opening picture, centred, with the rest of it", () => {
    const design = busyDesign();
    expect(design.picture).not.toEqual({ kind: "library", id: OPENING_IMAGE });
    const code = encodeDesign(design);
    dropped.id = design.picture.kind === "library" ? design.picture.id : null;
    try {
      const read = decodeDesign(code)!;
      expect(read.picture).toEqual({ kind: "library", id: OPENING_IMAGE });
      expect(read.framing).toEqual(CENTRED);
      expect({ ...read, picture: null, framing: null }).toEqual({ ...asDecoded(design), picture: null, framing: null });
      expect(decodeDesign(encodeDesign(read))).toEqual(read);
    } finally {
      dropped.id = null;
    }
  });

  it("is refused with a number longer than five bytes, which could only be a run toward NaN", () => {
    const plain: CodeDesign = { ...initialDesign(), picture: { kind: "own" }, layers: [{ ...newLayer("halftone", "l0"), opacity: 0 }], texts: [] };
    const bytes = fromBase64Url(encodeDesign(plain))!;
    // the version, flags, frame, layer count, its effect, its flags and its blend; then its opacity, 0 in one byte
    const at = 7;
    expect(bytes[at]).toBe(0);
    expect(decodeDesign(toBase64Url(bytes))?.layers[0].opacity).toBe(0);
    const opacity = (varint: number[]) => decodeDesign(toBase64Url([...bytes.slice(0, at), ...varint, ...bytes.slice(at + 1)]));
    // ~150 empty continuation bytes take the scale to Infinity and the value to NaN, which no bound refuses
    expect(opacity([...Array<number>(150).fill(0x80), 0x01])).toBeNull();
    expect(opacity([0x80, 0x80, 0x80, 0x80, 0x80, 0x01])).toBeNull();
    // a value in bounds, in its shortest form, still reads
    expect(opacity([0x90, 0x4e])?.layers[0].opacity).toBe(1);
  });

  it("never throws, and reads every changed byte as nothing or as a design in bounds", () => {
    // one layer and one text block with every field set, and a painted mask: every kind of field the code has
    const busy = busyDesign();
    const small = fromBase64Url(encodeDesign({ ...busy, layers: [{ ...busy.layers[0], mask: { ...busy.layers[0].mask, kind: "paint" } }], texts: busy.texts.slice(1, 2) }))!;
    for (let at = 0; at < small.length; at++) {
      for (const value of [0, 1, 127, 128, 255]) {
        const read = decodeDesign(toBase64Url(small.map((b, i) => (i === at ? value : b))));
        if (read) expect(decodeDesign(encodeDesign(read))).toEqual(read);
      }
    }
  }, 30_000);
});

describe("the code's tables", () => {
  it("name everything the tool offers, each once, in an order only ever added to", () => {
    expect(EFFECT_CODES).toEqual(expect.arrayContaining(EFFECTS.map((e) => e.id)));
    expect(PRESET_CODES).toEqual(expect.arrayContaining(WORK_PRESETS.map((p) => p.post)));
    expect(LIBRARY_CODES).toEqual(expect.arrayContaining(LIBRARY.map((l) => l.id)));
    expect(FONT_CODES).toEqual(expect.arrayContaining(FONTS.map((f) => f.id)));
    expect(PALETTE_CODES).toEqual(expect.arrayContaining(PALETTE_POOL.map((p) => p.post)));
    expect(FRAME_CODES).toEqual([...FRAMES, ...SPLITS].map((f) => f.id));
    expect(BLEND_CODES).toEqual(BLENDS.map((b) => b.id));
    expect(MASK_CODES).toEqual(MASK_KINDS.map((m) => m.id));
    expect(BAND_CODES).toEqual(["shadows", "mids", "highlights"]);
    for (const table of [EFFECT_CODES, PRESET_CODES, LIBRARY_CODES, FONT_CODES, PALETTE_CODES]) expect(new Set<string>(table).size).toBe(table.length);
    // the fields they're written in
    expect(EFFECT_CODES.length).toBeLessThanOrEqual(256);
    expect(PRESET_CODES.length).toBeLessThanOrEqual(256);
    expect(LIBRARY_CODES.length).toBeLessThanOrEqual(65536);
    expect(PALETTE_CODES.length).toBeLessThanOrEqual(65536);
  });

  it("keep every place they shipped with: a test of only ever adding to them", () => {
    // Each table's first entries, as this version shipped them, by fingerprint. Adding entries at the end keeps these;
    // reordering, renaming or removing any changes one, and would change what old links and saved designs mean.
    const shipped: [readonly string[], number, string][] = [
      [EFFECT_CODES, 80, "05cb6965241e2412"],
      [PRESET_CODES, 74, "21346bb38c1b7612"],
      [LIBRARY_CODES, 513, "67b4f19e2b522b46"],
      [FONT_CODES, 82, "d9c4e7e70be84ec8"],
      [PALETTE_CODES, 107, "2317918116372f55"],
      [FRAME_CODES, 10, "e300cad2dd391440"],
      [BLEND_CODES, 10, "288512ac28a811f6"],
      [MASK_CODES, 5, "6808ebfb0a8c51b7"],
      [BAND_CODES, 3, "637338144c472075"],
      [ALIGN_CODES, 3, "75d226d3348b5708"],
      [PLACEMENT_CODES, 3, "007e202a80731482"],
    ];
    for (const [table, length, fingerprint] of shipped) {
      expect(table.length).toBeGreaterThanOrEqual(length);
      expect(createHash("sha256").update(JSON.stringify(table.slice(0, length))).digest("hex").slice(0, 16), table.slice(0, 3).join(", ")).toBe(fingerprint);
    }
    expect(LIBRARY_CODES).toContain(OPENING_IMAGE);
  });

  it("keep every shipped effect's settings as old codes read them: a test of only ever adding to them", () => {
    // A number is written from its setting's lowest value, a choice by its value, a colour by its role, and a code
    // naming a key or a choice the effect doesn't have is no design at all. So changing a setting's min, lowering its
    // max, or renaming or removing a key, a choice or a colour role would shift or break every old link and saved
    // design that holds it. Each shipped effect's shapes, by fingerprint:
    const shipped: Record<string, string> = {
      halftone: "fc45bd95956e",
      barrier: "cec5ca8b82c9",
      gooey: "3869f774d993",
      newsprint: "9f38802fa5cc",
      typewriter: "09e2be24a782",
      riso: "5f4996c8cfd4",
      screenprint: "d8358bf3d5a2",
      duotone: "a93c4c784d8d",
      comic: "7f34e3334d5f",
      receipt: "8426d5127f28",
      letterpress: "8ab55ad1d347",
      stamp: "df7fa8e00738",
      banknote: "a1f0b1a6dbb6",
      linocut: "d143e58c2267",
      mezzotint: "9673b06ea4dd",
      ascii: "fedc1d360bea",
      pixel: "1be38548e512",
      dither: "8064e01ba485",
      flipdot: "652e3389ab2b",
      led: "0a12160ca7d7",
      rain: "0cd2e874caee",
      crt: "b1493c9b9510",
      voxel: "0b8722c810f3",
      tracker: "d3589e762cfd",
      glitch: "8dd9999d38a0",
      jpeg: "772d0e60979d",
      vhs: "8432ce755f2c",
      stretch: "6e5847bae7ba",
      photocopy: "68e0a7fed845",
      dust: "f86378174101",
      burn: "234a74216e39",
      lineart: "d31dbf20420d",
      filings: "3ca889b50c1b",
      stringart: "dfc3da6fe795",
      sketch: "e873c963cba5",
      crosshatch: "6d30236f473d",
      lines: "a5157fb2fb0f",
      stipple: "d90e2d90545a",
      pointillism: "d56f9d45b619",
      contour: "2c0f22fca310",
      ridges: "5fc4353e83fb",
      oneline: "ed22fdf0b2b0",
      paint: "826552149f0e",
      stained: "03538930ff41",
      reeded: "1305796fb30a",
      fogpane: "83bbc2dd9dcb",
      lens: "0595992f8106",
      dome: "5fe586899009",
      prism: "a542d7996e94",
      shatter: "5887b330915c",
      water: "65f5c6eed59b",
      distort: "d9ce4ab39c70",
      kaleido: "d8e967b885fd",
      focus: "941d05c5a4a3",
      motion: "a8db2d3c1b17",
      depthscan: "b6ac5afa4701",
      heatglow: "3f571556415d",
      film: "8d323f383d07",
      plate: "fb5ebed61fbb",
      photogram: "66b142b85160",
      infrared: "d3c86b4ca081",
      thermal: "a731a304d140",
      light: "656a1f3570fe",
      wind: "333bf2f4e258",
      fog: "1a2a8a1c9cbe",
      veil: "c6765f4a0f1f",
      palette: "77df05938b0f",
      sequin: "77841c61333e",
      chrome: "85788fd54a0c",
      perler: "0bb9f5b7477f",
      holo: "5673cf1dd86f",
      felt: "db552fb8b37e",
      knit: "b03c9148b47e",
      embroidery: "acab22fd9092",
      stitch: "33c47ab3d30a",
      bricks: "84103fc41089",
      mosaic: "158e42276afe",
      cutout: "9f0dfe5542e4",
      paper: "b3db1cfe3774",
      flow: "78b501653ae1",
    };
    const shapes = (id: string) => {
      const effect = effectById(id)!;
      return {
        settings: allSettings(effect).map((s) => (s.type === "number" ? [s.key, s.type, s.min, s.max, s.step] : s.type === "choice" ? [s.key, s.type, s.options.map((o) => o.value)] : [s.key, s.type, s.maxLength])),
        colours: effect.colours.roles.map((r) => [r.key, Boolean(r.optional)]),
        original: effect.colours.original?.custom.value ?? null,
        palette: Boolean(effect.colours.palette),
      };
    };
    expect(Object.keys(shipped)).toEqual(EFFECT_CODES.slice(0, 80));
    const changed = Object.entries(shipped).filter(([id, fingerprint]) => createHash("sha256").update(JSON.stringify(shapes(id))).digest("hex").slice(0, 12) !== fingerprint);
    expect(
      changed.map(([id]) => id),
      "Links and saved designs depend on these effects' settings. Only ever add a setting, a choice, a colour role or a higher max, then update the fingerprint here; never change a min, lower a max, or rename or remove a key or a choice.",
    ).toEqual([]);
  });
});
