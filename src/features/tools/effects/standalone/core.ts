/*!
 * Inspora Image Effects: this script applies a design made in the tool to pictures on a page.
 * Made with https://www.inspora.design/tools/effects
 * Terms of use: https://www.inspora.design/terms#policy-tool-exports
 */
import { type DrawLayer, drawLayer, drawStack, FLATTEN, type PlateKind, pictureSurface, type TextDrawing } from "../engine/draw";
import type { Effect } from "../engine/effect";
import { frameRect } from "../engine/framing";
import { SHADERS as COMPOSE_SHADERS } from "../engine/gpu/compose";
import { Gpu, type Surface } from "../engine/gpu/gpu";
import { present, SHADERS as PASS_SHADERS, type Source } from "../engine/gpu/passes";
import { SHADERS as TONE_SHADERS } from "../engine/gpu/tone";
import { setMonoFiles } from "../engine/helpers/fonts";
import { createLayerCache } from "../engine/layers";
import { deviceClass, fitWithin, type Limits, limitsFor } from "../engine/limits";
import type { StandaloneDesign, StandaloneFonts } from "./design";

// The core of the script the Code export carries (ticket 16): it draws a design on a picture with the engine's own
// modules (engine/draw.ts, the GPU passes, the effects), on the page's thread, with nothing loaded from anywhere. The
// export links it with the design's effects alone (export/link.ts), so it knows nothing of the other effects, the
// effects table or the editor. It touches the page only when asked to draw, so it can load where there is no page.

/** What the export links in: the design's effects by id, and the text drawing when the design has text. */
export type Parts = {
  readonly effects: Readonly<Record<string, Effect>>;
  readonly text: (TextDrawing & { readonly shaders: readonly string[]; readonly faceName: (fontId: string) => string }) | null;
};

export type Options = {
  /** The fonts the script carries. */
  readonly fonts?: StandaloneFonts;
  /** The longest side drawn, in pixels: 2048 unless given, and never past what the device can draw. */
  readonly maxSide?: number;
};

/** A picture to draw on: an image on the page (loaded, or loading), a canvas, a decoded bitmap or a file. */
export type Picture = HTMLImageElement | HTMLCanvasElement | ImageBitmap | Blob;

export const DEFAULT_SIDE = 2048;

type Engine = { gpu: Gpu; gl: WebGL2RenderingContext; canvas: OffscreenCanvas | HTMLCanvasElement; limits: Limits; prepared: WeakSet<Effect> };

/** The frame's size on a picture: its own shape, or the frame's, as much of the picture as fits, then within `side`. */
export function frameSize(ratio: number | null, picture: { width: number; height: number }, side: number) {
  const own = picture.width / picture.height, r = ratio && ratio > 0 ? ratio : own;
  const width = r >= own ? picture.width : picture.height * r;
  const height = r >= own ? picture.width / r : picture.height;
  return fitWithin(Math.max(1, Math.round(width)), Math.max(1, Math.round(height)), side);
}

const pause = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

export function standalone(parts: Parts) {
  let engine: Promise<Engine> | null = null;
  // one drawing at a time: the GPU and its canvas are shared
  let turn: Promise<unknown> = Promise.resolve();
  const fontLoads = new Map<string, Promise<void>>();

  function start(): Promise<Engine> {
    engine ??= (async () => {
      const canvas = typeof OffscreenCanvas !== "undefined" ? new OffscreenCanvas(1, 1) : document.createElement("canvas");
      const gl = canvas.getContext("webgl2", { alpha: false, antialias: false, depth: false, stencil: false, preserveDrawingBuffer: false }) as WebGL2RenderingContext | null;
      if (!gl) throw new Error("WebGL 2 isn’t available in this browser, so the picture is shown as it is.");
      const device = deviceClass({ userAgent: navigator.userAgent, maxTouchPoints: navigator.maxTouchPoints || 0 });
      const gpu = new Gpu(gl, limitsFor(device).spareBytes);
      await gpu.prepare([FLATTEN, ...PASS_SHADERS, ...TONE_SHADERS, ...COMPOSE_SHADERS, ...(parts.text?.shaders ?? [])]);
      return { gpu, gl, canvas, limits: limitsFor(device, gpu.facts), prepared: new WeakSet<Effect>() };
    })();
    engine.catch(() => (engine = null));
    return engine;
  }

  /** Loads the text fonts the script carries, each under the family name the engine sets its blocks in. */
  function loadFonts(fonts: StandaloneFonts | undefined): Promise<unknown> {
    if (fonts?.mono) setMonoFiles(fonts.mono);
    const text = parts.text;
    if (!text) return Promise.resolve(); // a design without text carries no text fonts
    return Promise.all(
      (fonts?.text ?? []).map((file) => {
        let load = fontLoads.get(file.url);
        if (!load) {
          const face = new FontFace(text.faceName(file.font), `url(${JSON.stringify(file.url)})`, { weight: file.weight });
          load = face.load().then(
            (loaded) => void document.fonts.add(loaded),
            () => console.warn(`Inspora Image Effects: the font ${file.font} didn’t load, so its text is set in another.`),
          );
          fontLoads.set(file.url, load);
        }
        return load;
      }),
    );
  }

  /** The picture decoded at its own size, within the device's largest, as the engine decodes a file. */
  async function decode(picture: Picture, maxSide: number): Promise<ImageBitmap> {
    if (typeof HTMLImageElement !== "undefined" && picture instanceof HTMLImageElement) await picture.decode();
    const options: ImageBitmapOptions = { premultiplyAlpha: "none", imageOrientation: "from-image", colorSpaceConversion: "default" };
    let bitmap = await createImageBitmap(picture, options);
    if (Math.max(bitmap.width, bitmap.height) > maxSide) {
      const fit = fitWithin(bitmap.width, bitmap.height, maxSide);
      const smaller = await createImageBitmap(bitmap, { ...options, resizeWidth: fit.width, resizeHeight: fit.height, resizeQuality: "high" });
      bitmap.close();
      bitmap = smaller;
    }
    return bitmap;
  }

  /** A surface as a PNG file. */
  async function pngOf({ gpu, gl, canvas, limits }: Engine, surface: Surface): Promise<Blob> {
    canvas.width = surface.width;
    canvas.height = surface.height;
    try {
      present(gpu, surface);
      if (gl.isContextLost()) throw new Error("The graphics card was reset while drawing. Reload the page to try again.");
      if ("transferToImageBitmap" in canvas) {
        const bitmap = canvas.transferToImageBitmap(), out = new OffscreenCanvas(surface.width, surface.height);
        out.getContext("2d")!.drawImage(bitmap, 0, 0);
        bitmap.close();
        return await out.convertToBlob({ type: "image/png" });
      }
      // the drawing buffer is read as toBlob is called, in the same task as the drawing
      return await new Promise<Blob>((resolve, reject) => canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error("The picture couldn’t be made."))), "image/png"));
    } finally {
      if (surface.width * surface.height * 4 > limits.spareBytes) canvas.width = canvas.height = 1;
    }
  }

  /** Draws the design on the picture: a PNG file of the frame, its long side `maxSide` at most. */
  function render(picture: Picture, design: StandaloneDesign, options: Options = {}): Promise<Blob> {
    const next = turn.then(async () => {
      const [ready] = await Promise.all([start(), loadFonts(options.fonts)]);
      const { gpu, limits, prepared } = ready;
      const bitmap = await decode(picture, limits.maxSide);
      let pic: Surface | null = null;
      const cache = createLayerCache<Surface, DrawLayer>(Infinity);
      const plates: Surface[] = [];
      try {
        pic = pictureSurface(gpu, bitmap);
        const size = frameSize(design.frame, bitmap, Math.min(options.maxSide ?? DEFAULT_SIDE, limits.maxSide));
        const source: Source = { surface: pic, rect: frameRect({ w: pic.width, h: pic.height }, size.width, size.height, design.framing), key: "picture" };
        const layers: DrawLayer[] = [];
        for (const layer of design.layers) {
          if (!(layer.opacity > 0)) continue;
          const effect = Object.hasOwn(parts.effects, layer.effect) ? parts.effects[layer.effect] : undefined;
          if (!effect) throw new Error(`This script doesn’t hold the effect “${layer.effect}”. Export the code again from Inspora Image Effects.`);
          if (!prepared.has(effect)) {
            await gpu.prepare(effect.shaders);
            prepared.add(effect);
          }
          layers.push(drawLayer(layer.effect, effect, layer.ownColours, layer.look, { blend: layer.blend, opacity: layer.opacity, mask: layer.mask }));
        }
        const { final, stack } = await drawStack(
          {
            gpu,
            cache,
            text: parts.text,
            plate: (_kind: PlateKind, _key: string, make: () => Surface) => {
              const surface = make();
              plates.push(surface);
              return surface;
            },
            dropPlates: () => undefined,
            checkpoint: pause, // lets the page run between layers and in a slow effect's steps
          },
          { source, size, full: size, layers, texts: design.texts },
        );
        try {
          return await pngOf(ready, final);
        } finally {
          if (final !== stack) gpu.release(final);
        }
      } finally {
        bitmap.close();
        cache.clear({ release: (s) => gpu.release(s) });
        gpu.release(pic, ...plates);
      }
    });
    turn = next.catch(() => undefined);
    return next;
  }

  /** Images drawn on, or being drawn on, so a second call leaves them be. */
  const shown = new WeakSet<HTMLImageElement>();

  /**
   * Draws the design on an image of the page and shows the result in its place (an address of the page's own, made
   * from the file). The image must be on the site, or served with CORS and given `crossorigin="anonymous"`: a browser
   * won't let a script read another site's picture. Where it can't draw, the image stays as it is and the console says why.
   */
  async function apply(image: HTMLImageElement, design: StandaloneDesign, options: Options = {}): Promise<void> {
    if (shown.has(image)) return;
    shown.add(image);
    try {
      const url = URL.createObjectURL(await render(image, design, options));
      // a srcset would choose another file over the drawn one
      for (const name of ["srcset", "sizes"]) {
        const value = image.getAttribute(name);
        if (value === null) continue;
        image.setAttribute(`data-inspora-${name}`, value);
        image.removeAttribute(name);
      }
      image.src = url;
    } catch (error) {
      shown.delete(image);
      console.warn("Inspora Image Effects couldn’t draw on this image, so it is shown as it is:", image, error);
    }
  }

  /** Applies the design to every image `selector` finds. */
  function applyAll(selector: string, design: StandaloneDesign, options: Options = {}): Promise<void[]> {
    return Promise.all(Array.from(document.querySelectorAll<HTMLImageElement>(selector), (image) => apply(image, design, options)));
  }

  return { render, apply, applyAll };
}
