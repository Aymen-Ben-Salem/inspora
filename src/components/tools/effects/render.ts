import { type Design, type Framing, type Layer, type Mask, MASK_GRID, MASK_LEVELS, type TextBlock, usesPictureColours } from "@/features/tools/effects/design";
import { type EffectCategory, type EffectEntry, effectById, type Tone } from "@/features/tools/effects/table";
import { fontById } from "@/features/tools/effects/text/fonts";

// STAND-IN RENDERING for the clickable mockup (Image Effects ticket 01). Ticket 05 replaces all of it with the real
// engine and effects. Four cheap plain-canvas looks (a dot screen, two colours, pixel blocks, a blur) stand in for the
// 80 effects, enough that layers, blends, masks, colours, tone and sliders visibly do something.

export type Picture = { image: CanvasImageSource; w: number; h: number };

type Look = "dots" | "two" | "blocks" | "blur";
const LOOK: Record<EffectCategory, Look> = { print: "dots", pixel: "blocks", glitch: "blocks", drawn: "two", glass: "blur", light: "two", material: "blocks" };
// A few effects whose category's stand-in would read wrongly.
const LOOK_OF: Record<string, Look> = {
  duotone: "two", riso: "two", screenprint: "two", linocut: "two", stamp: "two", letterpress: "two", receipt: "two", comic: "dots",
  dither: "dots", stipple: "dots", pointillism: "dots", sequin: "dots", perler: "dots", dust: "two", burn: "two", photocopy: "two",
  focus: "blur", motion: "blur", fog: "blur", veil: "blur", wind: "blur", light: "blur", palette: "two", thermal: "two", infrared: "two",
  crt: "blocks", led: "blocks", flipdot: "dots", rain: "blocks", voxel: "blocks", tracker: "blocks", mosaic: "blocks", bricks: "blocks",
};
export const lookOf = (effect: EffectEntry): Look => LOOK_OF[effect.id] ?? LOOK[effect.category];

/** How fine a layer's look is, 0 (coarse) to 1 (fine), from its first size-like setting. */
function fineness(effect: EffectEntry, layer: Layer): number {
  const keys = ["detail", "cells", "size", "scale", "amount", "blur", "strength"];
  const setting = keys.map((k) => effect.settings.find((s) => s.key === k && s.type === "number")).find(Boolean) ?? effect.settings.find((s) => s.type === "number");
  if (!setting || setting.type !== "number") return 0.5;
  const t = (Number(layer.values[setting.key] ?? setting.value) - setting.min) / (setting.max - setting.min || 1);
  const fine = setting.key === "detail" || setting.key === "cells" ? t : 1 - t;
  return Math.min(1, Math.max(0, fine));
}

const hex = (value: unknown, fallback: string): [number, number, number] => {
  const s = typeof value === "string" && /^#[0-9a-f]{6}$/i.test(value) ? value : fallback;
  return [parseInt(s.slice(1, 3), 16), parseInt(s.slice(3, 5), 16), parseInt(s.slice(5, 7), 16)];
};

/**
 * The two colours a stand-in prints in: the layer's darkest role as ink, its paper (or white) as paper. An effect
 * with no ink of its own, only a paper or backdrop (Pixel, Burn, Stitch, Mosaic…), prints in the picture's colours.
 */
function inks(effect: EffectEntry, layer: Layer): { ink: [number, number, number]; paper: [number, number, number]; original: boolean } {
  const roles = effect.colours.roles;
  const original = effect.ownColours || roles.every((r) => r.key === "paper") || usesPictureColours(effect, layer.values);
  const ink = roles.find((r) => r.key === "ink") ?? roles.find((r) => r.key !== "paper");
  return { ink: hex(ink ? layer.values[ink.key] : null, "#1e1e1d"), paper: hex(layer.values.paper, "#f4f1ea"), original };
}

export function canvasOf(w: number, h: number): HTMLCanvasElement {
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(w));
  canvas.height = Math.max(1, Math.round(h));
  return canvas;
}
const ctx2d = (canvas: HTMLCanvasElement, read = false) => canvas.getContext("2d", { willReadFrequently: read })!;

/** The picture covering w × h, with the framing's zoom and offset. */
export function drawFramed(ctx: CanvasRenderingContext2D, picture: Picture, w: number, h: number, framing: Framing) {
  const cover = Math.max(w / picture.w, h / picture.h) * framing.zoom;
  const dw = picture.w * cover;
  const dh = picture.h * cover;
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(picture.image, (w - dw) / 2 - framing.x * dw, (h - dh) / 2 - framing.y * dh, dw, dh);
}

/** A text block drawn into a canvas, with the system font closest to its family's group (the mockup loads no fonts). */
export function fontStack(text: Pick<TextBlock, "font">): string {
  const font = fontById(text.font);
  const fallback = { display: '"Arial Black", Impact, sans-serif', sans: "system-ui, -apple-system, Segoe UI, sans-serif", serif: 'Georgia, "Times New Roman", serif', pixel: '"Courier New", monospace', mono: "ui-monospace, Menlo, Consolas, monospace", hand: '"Segoe Print", "Bradley Hand", cursive' }[font?.group ?? "sans"];
  return `"${font?.family ?? "Inter"}", ${fallback}`;
}

function drawText(ctx: CanvasRenderingContext2D, text: TextBlock, w: number, h: number, fill?: string) {
  const size = text.size * h;
  ctx.save();
  ctx.translate(text.x * w, text.y * h);
  ctx.rotate((text.rotate * Math.PI) / 180);
  ctx.globalAlpha *= text.opacity;
  ctx.fillStyle = fill ?? text.colour;
  ctx.font = `${text.weight} ${size}px ${fontStack(text)}`;
  ctx.letterSpacing = `${text.spacing * size}px`;
  ctx.textAlign = text.align;
  ctx.textBaseline = "middle";
  const lines = wrapLines(ctx, text.text, text.width * w);
  const x = text.align === "left" ? (-text.width * w) / 2 : text.align === "right" ? (text.width * w) / 2 : 0;
  lines.forEach((line, i) => ctx.fillText(line, x, (i - (lines.length - 1) / 2) * size * text.line));
  ctx.restore();
}

function wrapLines(ctx: CanvasRenderingContext2D, value: string, width: number): string[] {
  const lines: string[] = [];
  for (const paragraph of value.split("\n")) {
    let line = "";
    for (const word of paragraph.split(/\s+/)) {
      const next = line ? `${line} ${word}` : word;
      if (line && ctx.measureText(next).width > width) {
        lines.push(line);
        line = word;
      } else line = next;
    }
    lines.push(line);
  }
  return lines;
}

/** Light of each pixel, 0–1 (Rec. 709). */
function lumaOf(data: Uint8ClampedArray, n: number): Float32Array {
  const luma = new Float32Array(n);
  for (let i = 0, p = 0; i < n; i++, p += 4) luma[i] = (0.2126 * data[p] + 0.7152 * data[p + 1] + 0.0722 * data[p + 2]) / 255;
  return luma;
}

/** The tone pass's first half, on the layer's own copy of the picture: contrast, light and invert. */
function toneIn(source: ImageData, tone: Tone, invert: boolean): ImageData {
  const out = new ImageData(new Uint8ClampedArray(source.data), source.width, source.height);
  const lut = new Uint8ClampedArray(256);
  for (let i = 0; i < 256; i++) {
    const v = (i - 128) * tone.contrast + 128 + tone.light * 255;
    lut[i] = invert ? 255 - v : v;
  }
  const d = out.data;
  for (let p = 0; p < d.length; p += 4) {
    d[p] = lut[d[p]];
    d[p + 1] = lut[d[p + 1]];
    d[p + 2] = lut[d[p + 2]];
  }
  return out;
}

/** The tone pass's second half, on the layer's result: glow, chroma, grain and vignette. */
function toneOut(canvas: HTMLCanvasElement, tone: Tone, seed: number) {
  const { width: w, height: h } = canvas;
  const ctx = ctx2d(canvas, true);
  if (tone.glow > 0.01) {
    const small = canvasOf(w / 8, h / 8);
    ctx2d(small).drawImage(canvas, 0, 0, small.width, small.height);
    ctx.save();
    ctx.globalCompositeOperation = "screen";
    ctx.globalAlpha = Math.min(1, tone.glow * 0.9);
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(small, 0, 0, w, h);
    ctx.restore();
  }
  if (tone.chroma < 0.01 && tone.grain < 0.01 && tone.vignette < 0.01) return;
  const image = ctx.getImageData(0, 0, w, h);
  const d = image.data;
  if (tone.chroma >= 0.01) {
    const shift = Math.max(1, Math.round(tone.chroma * w * 0.008));
    const copy = new Uint8ClampedArray(d);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const p = (y * w + x) * 4;
        d[p] = copy[(y * w + Math.min(w - 1, x + shift)) * 4];
        d[p + 2] = copy[(y * w + Math.max(0, x - shift)) * 4 + 2];
      }
    }
  }
  let s = seed * 9301 + 49297;
  const cx = w / 2;
  const cy = h / 2;
  const far = Math.hypot(cx, cy);
  for (let y = 0, p = 0; y < h; y++) {
    for (let x = 0; x < w; x++, p += 4) {
      let k = 0;
      if (tone.grain >= 0.01) {
        s = (s * 16807) % 2147483647;
        k += ((s / 2147483647) - 0.5) * tone.grain * 70;
      }
      let v = 1;
      if (tone.vignette >= 0.01) v = 1 - tone.vignette * 0.85 * Math.max(0, Math.hypot(x - cx, y - cy) / far - 0.35) ** 1.6 * 2.4;
      d[p] = d[p] * v + k;
      d[p + 1] = d[p + 1] * v + k;
      d[p + 2] = d[p + 2] * v + k;
    }
  }
  ctx.putImageData(image, 0, 0);
}

/** One layer's look, from its own toned copy of the picture, into a canvas the size of the frame. */
function renderLook(input: ImageData, effect: EffectEntry, layer: Layer): HTMLCanvasElement {
  const { width: w, height: h } = input;
  const out = canvasOf(w, h);
  const ctx = ctx2d(out, true);
  const look = lookOf(effect);
  const fine = fineness(effect, layer);
  const { ink, paper, original } = inks(effect, layer);
  const source = canvasOf(w, h);
  ctx2d(source).putImageData(input, 0, 0);

  if (look === "blur") {
    const k = 2 + (1 - fine) * 22;
    const small = canvasOf(w / k, h / k);
    const sctx = ctx2d(small);
    sctx.imageSmoothingQuality = "high";
    sctx.drawImage(source, 0, 0, small.width, small.height);
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(small, 0, 0, w, h);
    if (!original) {
      // a tint of the effect's colours over the soft picture
      ctx.globalCompositeOperation = "color";
      ctx.globalAlpha = 0.55;
      ctx.fillStyle = `rgb(${ink.join(" ")})`;
      ctx.fillRect(0, 0, w, h);
    }
    return out;
  }

  // The picture averaged into cells: one colour and light each. A Detail or Cells setting is the number of cells
  // across the long side, as the real effects read it; other sizes scale from coarse to fine.
  const count = effect.settings.find((s) => (s.key === "detail" || s.key === "cells") && s.type === "number");
  const across = count ? Math.min(240, Math.max(6, Number(layer.values[count.key] ?? 0))) : (Math.max(w, h) / Math.min(w, h)) * (6 + fine * (look === "dots" ? 70 : 90));
  const cell = Math.max(2, Math.max(w, h) / across);
  const cols = Math.max(1, Math.round(w / cell));
  const rows = Math.max(1, Math.round(h / cell));
  const grid = canvasOf(cols, rows);
  const gctx = ctx2d(grid, true);
  gctx.imageSmoothingQuality = "high";
  gctx.drawImage(source, 0, 0, cols, rows);
  const cells = gctx.getImageData(0, 0, cols, rows).data;

  if (look === "blocks") {
    if (original) {
      ctx.imageSmoothingEnabled = false;
      ctx.drawImage(grid, 0, 0, w, h);
      return out;
    }
    const mapped = gctx.createImageData(cols, rows);
    for (let p = 0; p < cells.length; p += 4) {
      const l = (0.2126 * cells[p] + 0.7152 * cells[p + 1] + 0.0722 * cells[p + 2]) / 255;
      const t = Math.round(l * 3) / 3;
      for (let c = 0; c < 3; c++) mapped.data[p + c] = ink[c] + (paper[c] - ink[c]) * t;
      mapped.data[p + 3] = 255;
    }
    gctx.putImageData(mapped, 0, 0);
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(grid, 0, 0, w, h);
    return out;
  }

  if (look === "dots") {
    const cw = w / cols;
    const ch = h / rows;
    ctx.fillStyle = original ? "#fbfaf7" : `rgb(${paper.join(" ")})`;
    ctx.fillRect(0, 0, w, h);
    if (!original) ctx.fillStyle = `rgb(${ink.join(" ")})`;
    for (let y = 0; y < rows; y++) {
      for (let x = 0; x < cols; x++) {
        const p = (y * cols + x) * 4;
        const l = (0.2126 * cells[p] + 0.7152 * cells[p + 1] + 0.0722 * cells[p + 2]) / 255;
        const r = Math.sqrt(1 - l) * Math.min(cw, ch) * 0.62;
        if (r < 0.3) continue;
        if (original) ctx.fillStyle = `rgb(${cells[p]} ${cells[p + 1]} ${cells[p + 2]})`;
        ctx.beginPath();
        ctx.arc((x + 0.5) * cw, (y + 0.5) * ch, r, 0, Math.PI * 2);
        ctx.fill();
      }
    }
    return out;
  }

  // two colours: the picture's light mapped from ink to paper, in a few steps as fine as the setting
  const image = ctx.createImageData(w, h);
  const d = image.data;
  const src = input.data;
  const steps = 2 + Math.round(fine * 6);
  for (let p = 0; p < d.length; p += 4) {
    const l = (0.2126 * src[p] + 0.7152 * src[p + 1] + 0.0722 * src[p + 2]) / 255;
    const t = Math.min(1, Math.round(l * steps) / steps);
    if (original) {
      d[p] = Math.round((src[p] / 255) * steps) * (255 / steps);
      d[p + 1] = Math.round((src[p + 1] / 255) * steps) * (255 / steps);
      d[p + 2] = Math.round((src[p + 2] / 255) * steps) * (255 / steps);
    } else for (let c = 0; c < 3; c++) d[p + c] = ink[c] + (paper[c] - ink[c]) * t;
    d[p + 3] = 255;
  }
  ctx.putImageData(image, 0, 0);
  return out;
}

const smooth = (edge0: number, edge1: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - edge0) / (edge1 - edge0 || 1e-6)));
  return t * t * (3 - 2 * t);
};

/** Where the layer shows, as the alpha of a canvas the size of the frame. */
function maskCanvas(mask: Mask, w: number, h: number, luma: Float32Array): HTMLCanvasElement | null {
  if (mask.kind === "none" && !mask.invert) return null;
  const canvas = canvasOf(w, h);
  const ctx = ctx2d(canvas, true);
  if (mask.kind === "none") return canvas; // inverted "everywhere" is nowhere
  if (mask.kind === "fade") {
    const { angle, at, soft } = mask.fade;
    const a = (angle * Math.PI) / 180;
    const dx = Math.cos(a);
    const dy = Math.sin(a);
    const half = (Math.abs(dx) * w + Math.abs(dy) * h) / 2;
    const from = (at - 0.5) * 2 * half;
    const width = Math.max(1, soft * half);
    const g = ctx.createLinearGradient(w / 2 + dx * (from - width), h / 2 + dy * (from - width), w / 2 + dx * (from + width), h / 2 + dy * (from + width));
    g.addColorStop(0, "rgb(0 0 0 / 0)");
    g.addColorStop(1, "#000");
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, w, h);
  } else if (mask.kind === "spot") {
    const { x, y, r, soft } = mask.spot;
    const radius = r * Math.max(w, h);
    const g = ctx.createRadialGradient(x * w, y * h, radius * (1 - soft) * 0.98, x * w, y * h, radius);
    g.addColorStop(0, "#000");
    g.addColorStop(1, "rgb(0 0 0 / 0)");
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, w, h);
  } else if (mask.kind === "paint") {
    const grid = canvasOf(MASK_GRID, MASK_GRID);
    const gctx = ctx2d(grid);
    const cells = gctx.createImageData(MASK_GRID, MASK_GRID);
    for (let i = 0; i < MASK_GRID * MASK_GRID; i++) cells.data[i * 4 + 3] = (parseInt(mask.paint[i] ?? "0", 16) / (MASK_LEVELS - 1)) * 255;
    gctx.putImageData(cells, 0, 0);
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(grid, 0, 0, w, h);
  } else {
    const centre = { shadows: 0.15, mids: 0.5, highlights: 0.85 }[mask.tone.band];
    const half = mask.tone.w / 2;
    const soft = Math.max(0.01, mask.tone.soft * 0.35);
    const image = ctx.createImageData(w, h);
    for (let i = 0; i < luma.length; i++) image.data[i * 4 + 3] = (1 - smooth(half, half + soft, Math.abs(luma[i] - centre))) * 255;
    ctx.putImageData(image, 0, 0);
  }
  if (mask.invert) {
    ctx.globalCompositeOperation = "xor";
    ctx.fillStyle = "#000";
    ctx.fillRect(0, 0, w, h);
  }
  return canvas;
}

export type RenderOptions = {
  /** Leave out the layers (Compare: the picture as it is). */
  plain?: boolean;
  /** Draw the Over text blocks too (tiles and exports; the stage shows them as editable type instead). */
  overText?: boolean;
};

/**
 * Draws a design into a canvas of its size: the picture framed, In text drawn into it, each visible layer from its own
 * toned copy of the picture with its blend, opacity and mask, then Inside and (optionally) Over text.
 */
export function renderDesign(target: HTMLCanvasElement, picture: Picture, design: Pick<Design, "framing" | "layers" | "texts">, options: RenderOptions = {}) {
  const { width: w, height: h } = target;
  const base = canvasOf(w, h);
  const bctx = ctx2d(base, true);
  drawFramed(bctx, picture, w, h, design.framing);
  for (const text of design.texts) if (text.placement === "in") drawText(bctx, text, w, h);
  const out = ctx2d(target);
  out.save();
  out.globalCompositeOperation = "source-over";
  out.globalAlpha = 1;
  out.drawImage(base, 0, 0);
  out.restore();
  const layers = options.plain ? [] : design.layers.filter((layer) => !layer.hidden && layer.opacity > 0);
  if (layers.length) {
    const pixels = bctx.getImageData(0, 0, w, h);
    const luma = lumaOf(pixels.data, w * h);
    const inside = design.texts.filter((t) => t.placement === "inside");
    const result = inside.length ? canvasOf(w, h) : target;
    const rctx = ctx2d(result);
    if (inside.length) rctx.drawImage(base, 0, 0);
    layers.forEach((layer, i) => {
      const effect = effectById(layer.effect);
      if (!effect) return;
      const look = renderLook(toneIn(pixels, layer.tone, layer.tone.invert && effect.invert), effect, layer);
      toneOut(look, layer.tone, i + 1);
      const mask = maskCanvas(layer.mask, w, h, luma);
      if (mask) {
        const lctx = ctx2d(look);
        lctx.globalCompositeOperation = "destination-in";
        lctx.drawImage(mask, 0, 0);
      }
      rctx.save();
      rctx.globalCompositeOperation = layer.blend;
      rctx.globalAlpha = layer.opacity;
      rctx.drawImage(look, 0, 0);
      rctx.restore();
    });
    if (inside.length) {
      // the effects only within the letters, over the plain picture
      const letters = canvasOf(w, h);
      const lctx = ctx2d(letters);
      for (const text of inside) drawText(lctx, { ...text, opacity: 1 }, w, h, "#000");
      rctx.globalCompositeOperation = "destination-in";
      rctx.drawImage(letters, 0, 0);
      out.drawImage(result, 0, 0);
    }
  }
  if (options.overText) for (const text of design.texts) if (text.placement === "over") drawText(out, text, w, h);
}

/** The picture's average colours, for a quick palette: `count` colours from light to dark. */
export function pictureColours(picture: Picture, count: number): string[] {
  const canvas = canvasOf(24, 24);
  const ctx = ctx2d(canvas, true);
  ctx.drawImage(picture.image, 0, 0, 24, 24);
  const d = ctx.getImageData(0, 0, 24, 24).data;
  const pixels: [number, number, number, number][] = [];
  for (let p = 0; p < d.length; p += 4) pixels.push([d[p], d[p + 1], d[p + 2], 0.2126 * d[p] + 0.7152 * d[p + 1] + 0.0722 * d[p + 2]]);
  pixels.sort((a, b) => b[3] - a[3]);
  const step = pixels.length / count;
  return Array.from({ length: count }, (_, i) => {
    const slice = pixels.slice(Math.floor(i * step), Math.floor((i + 1) * step));
    const mean = [0, 1, 2].map((c) => Math.round(slice.reduce((sum, px) => sum + px[c], 0) / slice.length));
    return `#${mean.map((v) => v.toString(16).padStart(2, "0")).join("")}`;
  });
}
