"use client";

import { paletteFromPixels } from "@/features/tools/color/image-palette";
import type { PictureRef } from "@/features/tools/effects/design";
import { libraryImage, libraryUrl } from "@/features/tools/effects/library";
import type { PictureSource } from "@/features/tools/effects/engine/protocol";

/**
 * One of your images: kept on this device for this visit (ticket 06 keeps them in the browser). The engine draws on
 * its file; tiles on a small copy; the Image tab shows the copy by its address.
 */
export type OwnImage = { id: string; name: string; file: Blob; url: string; tile: Blob; tileUrl: string; w: number; h: number; bytes: number };

const loads = new Map<string, Promise<HTMLImageElement>>();
/** An image, loaded once a page and kept: library pictures come from our storage, so they ask for CORS. */
export function loadImage(url: string): Promise<HTMLImageElement> {
  let load = loads.get(url);
  if (!load) {
    load = new Promise((resolve, reject) => {
      const image = new Image();
      image.crossOrigin = "anonymous";
      image.decoding = "async";
      image.onload = () => resolve(image);
      image.onerror = () => {
        loads.delete(url);
        reject(new Error(`The picture didn't load: ${url}`));
      };
      image.src = url;
    });
    loads.set(url, load);
  }
  return load;
}

/** Where a picture is, full size or as a tile, and its size. */
export function pictureSource(ref: PictureRef, media: string, own: readonly OwnImage[], size: "full" | "tile") {
  if (ref.kind === "own") {
    const image = own.find((o) => o.id === ref.id);
    return image ? { url: size === "tile" ? image.tileUrl : image.url, w: image.w, h: image.h, name: image.name } : null;
  }
  const image = libraryImage(ref.id);
  return image ? { url: libraryUrl(media, image.id, size), w: image.w, h: image.h, name: image.title } : null;
}

/** Up to `count` colours that stand for a picture, darkest first, read from its tile (the Colours tab's From your picture). */
export async function pictureColours(url: string, count = 5): Promise<string[] | null> {
  const image = await loadImage(url);
  const width = 96;
  const height = Math.max(1, Math.min(384, Math.round((width * image.naturalHeight) / Math.max(1, image.naturalWidth))));
  const canvas = document.createElement("canvas");
  Object.assign(canvas, { width, height });
  const context = canvas.getContext("2d", { willReadFrequently: true });
  if (!context) return null;
  context.drawImage(image, 0, 0, width, height);
  return paletteFromPixels(context.getImageData(0, 0, width, height).data, count);
}

/** A picture as an engine takes it, with a key that names it: the same picture at the same size has the same key. */
export type EnginePicture = { readonly key: string } & PictureSource;

/** The picture as the engine takes it: a library picture by its address, at full size or as a tile, or your file. */
export function enginePicture(ref: PictureRef, media: string, own: readonly OwnImage[], size: "full" | "tile"): EnginePicture | null {
  if (ref.kind === "own") {
    const image = own.find((o) => o.id === ref.id);
    return image ? { key: `own:${image.id}:${size}`, blob: size === "tile" ? image.tile : image.file } : null;
  }
  const image = libraryImage(ref.id);
  if (!image) return null;
  const url = libraryUrl(media, image.id, size);
  return { key: url, url };
}
