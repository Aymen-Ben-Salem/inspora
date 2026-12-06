"use client";

import { type CSSProperties, useEffect, useRef, useState } from "react";
import type { WorkMedia } from "@/features/tools/backgrounds/presets/catalog-work";
import { cropPlacement } from "@/features/tools/backgrounds/presets/crop";
import type { Crop } from "@/features/tools/backgrounds/presets/types";

/** The clips on the page: one plays at a time, so starting one pauses the others. */
const clips = new Set<HTMLVideoElement>();
function playAlone(this: HTMLVideoElement) {
  for (const other of clips) if (other !== this && !other.paused) other.pause();
}

/**
 * A work's clip or picture from the catalog (its own URL, nothing copied), zoomed so the part its preset was
 * matched to (`crop`) fills the box. The box is the className's: it must be positioned and hide its overflow.
 * One clip plays at a time on the page.
 */
export function CroppedMedia({ media, crop, className, playing = true }: { media: WorkMedia; crop: Crop; className?: string; playing?: boolean }) {
  const box = useRef<HTMLDivElement>(null);
  const video = useRef<HTMLVideoElement>(null);
  const [size, setSize] = useState<{ width: number; height: number } | null>(null);

  useEffect(() => {
    const node = box.current;
    if (!node) return;
    const observer = new ResizeObserver(([entry]) => setSize({ width: entry.contentRect.width, height: entry.contentRect.height }));
    observer.observe(node);
    return () => observer.disconnect();
  }, []);
  useEffect(() => {
    const clip = video.current;
    if (!clip) return;
    clips.add(clip);
    clip.addEventListener("play", playAlone);
    return () => {
      clips.delete(clip);
      clip.removeEventListener("play", playAlone);
    };
  }, [media.src]);
  useEffect(() => {
    const clip = video.current;
    if (!clip) return;
    if (playing) clip.play().catch(() => {}); // a browser that won't autoplay shows the poster
    else clip.pause();
  }, [playing]);

  const place = size && size.width > 0 && size.height > 0 ? cropPlacement(crop, media, size) : null;
  const style: CSSProperties = place
    ? { position: "absolute", left: place.left, top: place.top, width: place.width, height: place.height, maxWidth: "none" }
    : { visibility: "hidden" };
  return (
    <div ref={box} className={className}>
      {media.type === "video" ? (
        <video ref={video} src={media.src} poster={media.poster ?? undefined} style={style} autoPlay={playing} muted loop playsInline aria-label={media.alt} />
      ) : (
        // eslint-disable-next-line @next/next/no-img-element -- the catalog's own sized variant, not re-encoded here
        <img src={media.src} alt={media.alt} style={style} />
      )}
    </div>
  );
}
