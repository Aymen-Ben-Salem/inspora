"use client";

import { useEffect, useRef, useState } from "react";
import type { Layer, PictureRef, TextBlock } from "@/features/tools/effects/design";
import { CENTRED } from "@/features/tools/effects/design";
import { libraryImage, libraryUrl } from "@/features/tools/effects/library";
import { type Picture, renderDesign } from "./render";

/** One of your images: kept on this device for this visit (the mockup keeps them in memory only). */
export type OwnImage = { id: string; name: string; url: string; tileUrl: string; w: number; h: number; bytes: number };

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

/** The picture a design is on, once loaded (null while it loads). */
export function usePicture(ref: PictureRef, media: string, own: readonly OwnImage[], size: "full" | "tile"): Picture | null {
  const source = pictureSource(ref, media, own, size);
  const url = source?.url ?? null;
  const [loaded, setLoaded] = useState<{ url: string; picture: Picture } | null>(null);
  useEffect(() => {
    if (!url) return;
    let live = true;
    loadImage(url).then(
      (image) => live && setLoaded({ url, picture: { image, w: image.naturalWidth, h: image.naturalHeight } }),
      () => undefined,
    );
    return () => {
      live = false;
    };
  }, [url]);
  return loaded && loaded.url === url ? loaded.picture : null;
}

// Tiles draw in a queue, a few milliseconds a frame, and only while on screen: 80 effects and the presets never
// hold up the page.
const queue = new Map<HTMLCanvasElement, () => void>();
let pumping = false;
function pump() {
  const start = performance.now();
  for (const [canvas, job] of queue) {
    queue.delete(canvas);
    job();
    if (performance.now() - start > 8) break;
  }
  if (queue.size) requestAnimationFrame(pump);
  else pumping = false;
}
function enqueue(canvas: HTMLCanvasElement, job: () => void) {
  queue.set(canvas, job);
  if (!pumping) {
    pumping = true;
    requestAnimationFrame(pump);
  }
}

/** Your picture in a look: a tile's still, drawn when it comes into view and again when what it shows changes. */
export function Tile({ picture, layers, texts, className, width, height }: { picture: Picture | null; layers: readonly Layer[]; texts?: readonly TextBlock[]; className?: string; width: number; height: number }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [seen, setSeen] = useState(false);
  const key = JSON.stringify([layers, texts]);
  const latest = useRef({ layers, texts });
  useEffect(() => {
    latest.current = { layers, texts };
  });
  useEffect(() => {
    const node = canvas.current;
    if (!node || seen) return;
    const observer = new IntersectionObserver((entries) => entries.some((e) => e.isIntersecting) && setSeen(true), { rootMargin: "160px" });
    observer.observe(node);
    return () => observer.disconnect();
  }, [seen]);
  useEffect(() => {
    const node = canvas.current;
    if (!node || !picture || !seen) return;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const w = Math.round(width * dpr);
    const h = Math.round(height * dpr);
    if (node.width !== w || node.height !== h) Object.assign(node, { width: w, height: h });
    enqueue(node, () => renderDesign(node, picture, { framing: CENTRED, layers: latest.current.layers, texts: latest.current.texts ?? [] }, { overText: true }));
    return () => {
      queue.delete(node);
    };
    // the key holds everything the tile shows
  }, [picture, seen, key, width, height]);
  return <canvas ref={canvas} width={width} height={height} className={className} aria-hidden="true" />;
}
