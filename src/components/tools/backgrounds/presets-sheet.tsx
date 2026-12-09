"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { ARCHIVE_PALETTES } from "@/features/tools/color/archive-palettes";
import { designCredits } from "@/features/tools/backgrounds/credits";
import { creditLine } from "@/features/tools/credits/credit";
import { lookById } from "@/features/tools/backgrounds/looks";
import { HOUSE_PRESETS, type Preset, WORK_PRESETS, type WorkPreset, presetDesign } from "@/features/tools/backgrounds/presets";
import { type WorkMedia, type Works, workHref } from "@/features/tools/credits/works";
import { queueStill } from "@/features/tools/backgrounds/renderer";
import { CroppedMedia } from "./cropped-media";
import { cssStill } from "./live-canvas";
import s from "./presets-sheet.module.css";

// The team's contact sheet for ticket 05 (Preview only): every preset drawn still by the real renderer, each one
// made after a work beside that work's poster zoomed to the part it was matched to (hover plays the clip), with
// the credit the editor gives it; then Inspora's own presets and the archive palettes. Titles, creators and media
// come from this site's catalog; what isn't public there is listed as hidden.

const TILE_WIDTH = 400;
const TILE_HEIGHT = 250;

/** The work's still: a video's poster or the picture's small size (the clip plays only on hover). */
const posterOf = (media: WorkMedia): WorkMedia => (media.poster ? { ...media, type: "image", src: media.poster } : media);

export function PresetsSheet({ works }: { works: Works }) {
  const [hovered, setHovered] = useState<string | null>(null);
  const shown = WORK_PRESETS.filter((p) => works[p.post]);
  const hidden = WORK_PRESETS.filter((p) => !works[p.post]);
  const palettesHidden = ARCHIVE_PALETTES.filter((p) => !works[p.post]);
  const listed = HOUSE_PRESETS.filter((p) => p.listed).length;

  return (
    <main className={s.sheet}>
      <header className={s.head}>
        <h1>Presets</h1>
        <p>
          Preview only, for the team. {HOUSE_PRESETS.length} of Inspora’s own ({listed} listed in the editor, {HOUSE_PRESETS.length - listed} kept unlisted),{" "}
          {WORK_PRESETS.length} made after works on Inspora and {ARCHIVE_PALETTES.length} palettes from works, drawn still by the real renderer. Each preset
          after a work sits beside the work’s poster, zoomed to the part it was matched to; hover to play the clip. Titles, creators and media are this
          site’s catalog’s: a work that isn’t public here hides its preset and palette.
        </p>
        <p className={s.status} data-hidden={hidden.length + palettesHidden.length || undefined}>
          {hidden.length || palettesHidden.length
            ? `Hidden here (not public in this catalog): ${[...new Set([...hidden.map((p) => p.post), ...palettesHidden.map((p) => p.post)])].join(", ")}.`
            : `All ${WORK_PRESETS.length} works and ${ARCHIVE_PALETTES.length} palettes are public in this catalog.`}
        </p>
      </header>

      <h2 className={s.sectionHead}>After works on Inspora <span>{shown.length}</span></h2>
      <ul className={s.pairs}>
        {shown.map((preset) => (
          <WorkPair key={preset.id} preset={preset} works={works} playing={hovered === preset.id} onHover={(on) => setHovered(on ? preset.id : null)} />
        ))}
      </ul>

      <h2 className={s.sectionHead}>Inspora’s own <span>{HOUSE_PRESETS.length}</span></h2>
      <ul className={s.grid}>
        {HOUSE_PRESETS.map((preset) => (
          <li key={preset.id} className={s.tile} data-preset={preset.id}>
            <PresetStill preset={preset} />
            <span className={s.name}>{preset.name}{preset.id === "folio" ? " · opens the tool" : ""}</span>
            <span className={s.meta}>
              {preset.group} · {lookById(preset.design.look).name}
              {preset.listed ? "" : " · unlisted"}
            </span>
          </li>
        ))}
      </ul>

      <h2 className={s.sectionHead}>Palettes from works <span>{ARCHIVE_PALETTES.length - palettesHidden.length}</span></h2>
      <ul className={s.palettes}>
        {ARCHIVE_PALETTES.filter((p) => works[p.post]).map((palette) => {
          const work = works[palette.post];
          return (
            <li key={palette.post} data-palette={palette.post}>
              <span className={s.strip}>{palette.colours.map((c, i) => <i key={i} style={{ background: c }} title={c} />)}</span>
              <span className={s.meta}>
                Colours from <a href={workHref(palette.post)}>{work.title}</a> by @{work.creator.username}
              </span>
            </li>
          );
        })}
      </ul>
    </main>
  );
}

function PresetStill({ preset }: { preset: Preset }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const design = useMemo(() => presetDesign(preset), [preset]);
  useEffect(() => {
    if (canvas.current) queueStill(design, canvas.current, 0);
  }, [design]);
  return <canvas ref={canvas} width={TILE_WIDTH} height={TILE_HEIGHT} style={cssStill(preset.design.colours)} aria-label={`${preset.kind === "house" ? preset.name : preset.post}, drawn by the renderer`} role="img" />;
}

function WorkPair({ preset, works, playing, onHover }: { preset: WorkPreset; works: Works; playing: boolean; onHover: (on: boolean) => void }) {
  const work = works[preset.post];
  const credits = useMemo(() => designCredits(presetDesign(preset), { preset: preset.id, palette: null }, works), [preset, works]);
  const media = work.media;
  const [x, y, w, h] = preset.crop;
  return (
    <li className={s.pair} data-preset={preset.id} onPointerEnter={() => onHover(true)} onPointerLeave={() => onHover(false)}>
      <div className={s.sides}>
        {media ? (
          <CroppedMedia media={playing && media.type === "video" ? media : posterOf(media)} crop={preset.crop} className={s.original} />
        ) : (
          <div className={s.original} data-empty>No media</div>
        )}
        <PresetStill preset={preset} />
      </div>
      <span className={s.name}>
        <a href={workHref(preset.post)}>{work.title}</a> by @{work.creator.username}
      </span>
      <span className={s.meta}>
        {creditLine(credits)} · {lookById(preset.design.look).name} · crop {[x, y, w, h].map((v) => v.toFixed(2)).join(", ")}
      </span>
    </li>
  );
}
