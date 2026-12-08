"use client";

import { ImagePlus, Replace, X } from "lucide-react";
import { LIBRARY, LIBRARY_SERIES, libraryUrl } from "@/features/tools/effects/library";
import { Group, Option, OptionGroup } from "../picker";
import styles from "../tools.module.css";
import type { EditorApi } from "./editor-api";
import type { OwnImage } from "./pictures";
import fx from "./effects.module.css";

/** Up to 12 of your images are kept (in the mockup, for this visit). */
export const MAX_OWN = 12;
const megabytes = (bytes: number) => (bytes < 1e6 ? `${Math.max(1, Math.round(bytes / 1e3))} KB` : `${(bytes / 1e6).toFixed(1)} MB`);

type Props = {
  api: EditorApi;
  media: string;
  own: readonly OwnImage[];
  picture: { name: string; w: number; h: number } | null;
  onPickFile: () => void;
  onUse: (ref: EditorApi["design"]["picture"]) => void;
  onRemoveOwn: (id: string) => void;
};

/** The Image panel: the picture in use, your images, and the library by series. */
export function ImagePanel({ api, media, own, picture, onPickFile, onUse, onRemoveOwn }: Props) {
  const ref = api.design.picture;
  const count = api.design.layers.filter((l) => !l.hidden).length;
  return (
    <>
      <Group title="Your picture">
        <div className={fx.pictureLine}>
          {ref.kind === "library" ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={libraryUrl(media, ref.id, "tile")} alt="" />
          ) : (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={own.find((o) => o.id === ref.id)?.tileUrl} alt="" />
          )}
          <span>
            <b>{picture?.name ?? "Loading…"}</b>
            <small>{picture ? `${picture.w} × ${picture.h} · ${count ? `${count} ${count === 1 ? "effect" : "effects"}` : "no effect"}` : ""}</small>
          </span>
        </div>
        <button type="button" className={styles.secondary} onClick={onPickFile}><Replace size={14} aria-hidden="true" />Replace image</button>
      </Group>
      <Group title={`Your images${own.length ? ` · ${own.length} of ${MAX_OWN}` : ""}`}>
        <ul className={fx.ownGrid} aria-label="Your images">
          {own.map((image) => (
            <li key={image.id}>
              <button type="button" className={fx.ownTile} aria-pressed={ref.kind === "own" && ref.id === image.id} aria-label={`Use ${image.name}`} onClick={() => onUse({ kind: "own", id: image.id })}>
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={image.tileUrl} alt="" />
              </button>
              <button type="button" className={`${styles.savedRemove} ${fx.ownRemove}`} aria-label={`Remove ${image.name}`} onClick={() => onRemoveOwn(image.id)}>
                <X size={12} strokeWidth={2.25} aria-hidden="true" />
              </button>
            </li>
          ))}
          {own.length < MAX_OWN ? (
            <li>
              <button type="button" className={fx.addTile} onClick={onPickFile}>
                <ImagePlus size={18} strokeWidth={1.75} aria-hidden="true" />
                <span>Add image</span>
              </button>
            </li>
          ) : null}
        </ul>
        <p className={styles.note}>Pick a file, drop one on the tool or paste one. PNG, JPEG, WebP, GIF or AVIF up to 40 MB. Your images stay on this device{own.length ? `; ${megabytes(own.reduce((sum, o) => sum + o.bytes, 0))} here now` : ""}.</p>
      </Group>
      {LIBRARY_SERIES.map((series) => {
        const images = LIBRARY.filter((image) => image.series === series);
        if (!images.length) return null;
        // the picture in use takes the group's tab stop; else its first tile
        const inUse = ref.kind === "library" && images.some((image) => image.id === ref.id);
        return (
          <OptionGroup key={series} label={series} count={images.length} columns="small" onPreviewEnd={api.leaveTrial}>
            {images.map((image, i) => (
              <Option key={image.id} label={image.title} selected={ref.kind === "library" && ref.id === image.id} focusable={inUse ? ref.id === image.id : i === 0} onSelect={() => onUse({ kind: "library", id: image.id })}>
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img className={`${styles.tileThumb} ${fx.libraryThumb}`} src={libraryUrl(media, image.id, "tile")} alt="" loading="lazy" decoding="async" />
                <span className={styles.tileName}>{image.title}</span>
              </Option>
            ))}
          </OptionGroup>
        );
      })}
      <p className={styles.note}>The library holds 513 pictures in 9 series; this mockup carries 20 of them.</p>
    </>
  );
}
