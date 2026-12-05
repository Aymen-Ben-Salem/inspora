"use client";

import type { PointerEvent } from "react";
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { LOOKS, isLookId, lookById, type Look, type LookId } from "@/features/tools/backgrounds/looks";
import { LOOP_SECONDS, TAU, lookDesign, queueStill, type BackgroundDesign } from "@/features/tools/backgrounds/renderer";
import { LiveCanvas, cssStill, type LiveCanvasHandle } from "./live-canvas";
import s from "./looks-sheet.module.css";

// The team's contact sheet for ticket 03 (Preview only): every look drawn by the real renderer at its default
// settings, to compare with Marko's build, and one look large with its settings to try. The address keeps the
// look shown (#ring), so a look can be linked.

const onHash = (change: () => void) => {
  window.addEventListener("hashchange", change);
  return () => window.removeEventListener("hashchange", change);
};
const lookInHash = (): LookId => {
  const id = window.location.hash.slice(1);
  return isLookId(id) ? id : "folio";
};

const onMotionSetting = (change: () => void) => {
  const query = window.matchMedia("(prefers-reduced-motion: reduce)");
  query.addEventListener("change", change);
  return () => query.removeEventListener("change", change);
};
const prefersReducedMotion = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;

type Tweaks = Partial<Pick<BackgroundDesign, "size" | "warp" | "extra" | "seed" | "centre" | "mirror">>;

const TILE_WIDTH = 400;
const TILE_HEIGHT = 250;
const TILE_FRAME_MS = 83; // tiles move at about 12 frames a second, so the stage keeps the GPU

export function LooksSheet() {
  const lookId = useSyncExternalStore(onHash, lookInHash, () => "folio" as LookId);
  const look = lookById(lookId);
  const reducedMotion = useSyncExternalStore(onMotionSetting, prefersReducedMotion, () => false);
  const [pressedPlay, setPressedPlay] = useState<boolean | null>(null);
  const playing = pressedPlay ?? !reducedMotion;
  const [speed, setSpeed] = useState(0.4);
  const [tweaks, setTweaks] = useState<Partial<Record<LookId, Tweaks>>>({});
  const design = useMemo(() => ({ ...lookDesign(look, speed), ...tweaks[look.id] }), [look, speed, tweaks]);
  const tweak = (patch: Tweaks) => setTweaks((all) => ({ ...all, [look.id]: { ...all[look.id], ...patch } }));

  const live = useRef<LiveCanvasHandle>(null);
  const picture = useRef<HTMLDivElement>(null);
  const [readout, setReadout] = useState("");
  useEffect(() => {
    let frames = 0;
    let at = performance.now();
    const timer = setInterval(() => {
      const stats = live.current?.stats();
      const now = performance.now();
      if (!stats) return;
      const fps = Math.round(((stats.frames - frames) * 1000) / (now - at));
      frames = stats.frames;
      at = now;
      setReadout(`${stats.playing ? `${fps} fps` : "paused"} · ${stats.width}×${stats.height} px · resolution ${Math.round(stats.scale * 100)}% · ${stats.status}`);
      // for the team's browser checks
      const node = picture.current;
      if (node) Object.assign(node.dataset, { fps: String(fps), frames: String(stats.frames), scale: String(stats.scale), size: `${stats.width}x${stats.height}`, status: stats.status });
    }, 500);
    return () => clearInterval(timer);
  }, []);

  const dragging = useRef(false);
  const centreFrom = (event: PointerEvent<HTMLDivElement>) => {
    const box = event.currentTarget.getBoundingClientRect();
    const clamp = (v: number) => Math.round(Math.max(-1, Math.min(1, v)) * 100) / 100;
    tweak({ centre: [clamp(((event.clientX - box.left) / box.width) * 2 - 1), clamp(((event.clientY - box.top) / box.height) * 2 - 1)] });
  };

  const [animateTiles, setAnimateTiles] = useState<boolean | null>(null);
  const tilesMove = animateTiles ?? !reducedMotion;
  const tilePhase = useTileClock(tilesMove);
  const mirror = design.mirror ?? [false, false];
  const loopSeconds = speed > 0 ? Math.round(LOOP_SECONDS / speed) : null;

  return (
    <main className={s.sheet}>
      <header className={s.head}>
        <h1>Looks</h1>
        <p>
          Preview only, for the team. The 27 looks drawn by the real renderer (ticket 03), each at its default settings: its own colours,
          Size 1, Warp 0.5. Pick one to see it large and try its settings. Effects, presets and the editor come in tickets 04 to 06.
        </p>
      </header>

      <section className={s.stage} aria-label={`${look.name}, live`}>
        <div
          ref={picture}
          className={s.picture}
          data-look={look.id}
          onPointerDown={(event) => {
            if (event.button !== 0) return;
            dragging.current = true;
            event.currentTarget.setPointerCapture(event.pointerId);
            centreFrom(event);
          }}
          onPointerMove={(event) => dragging.current && centreFrom(event)}
          onPointerUp={() => (dragging.current = false)}
        >
          <LiveCanvas design={design} playing={playing} className={s.live} handle={live} warmOtherLooks />
          <span className={s.centre} style={{ left: `${50 + design.centre[0] * 50}%`, top: `${50 + design.centre[1] * 50}%` }} />
        </div>

        <div className={s.controls}>
          <div>
            <h2>{look.name}</h2>
            <p className={s.about}>{look.about}</p>
            {look.shapeAfter ? (
              <p className={s.credit}>
                Shape after{" "}
                <a href={`/posts/${look.shapeAfter.post}`}>{look.shapeAfter.title}</a> by @{look.shapeAfter.creator.handle}
              </p>
            ) : null}
          </div>

          <div className={s.group}>
            <h3>Adjust</h3>
            <Slider label="Size" min={0.5} max={2} value={design.size} onChange={(size) => tweak({ size })} />
            <Slider label="Warp" min={0} max={1} value={design.warp} onChange={(warp) => tweak({ warp })} />
            <Slider label="Speed" min={0} max={2} value={speed} onChange={setSpeed} />
            {look.extra ? <Slider label={look.extra.label} min={0} max={1} value={design.extra} onChange={(extra) => tweak({ extra })} /> : null}
            <div className={s.row}>
              <span>Arrangement {design.seed + 1}</span>
              <button type="button" className={s.button} onClick={() => tweak({ seed: (design.seed + 31) % 32 })} aria-label="Previous arrangement">−</button>
              <button type="button" className={s.button} onClick={() => tweak({ seed: (design.seed + 1) % 32 })} aria-label="Next arrangement">+</button>
            </div>
          </div>

          <div className={s.group}>
            <h3>Position</h3>
            <div className={s.row}>
              <button type="button" className={s.button} aria-pressed={mirror[0]} onClick={() => tweak({ mirror: [!mirror[0], mirror[1]] })}>Mirror left–right</button>
              <button type="button" className={s.button} aria-pressed={mirror[1]} onClick={() => tweak({ mirror: [mirror[0], !mirror[1]] })}>Mirror top–bottom</button>
              <button type="button" className={s.button} onClick={() => tweak({ centre: [0, 0] })}>Reset centre</button>
            </div>
            <p className={s.readout}>Drag on the picture to move the centre.</p>
          </div>

          <div className={s.group}>
            <h3>Its own colours</h3>
            <div className={s.swatches}>
              {look.palette.map((colour, i) => (
                <span key={i} style={{ background: colour }} title={colour} />
              ))}
            </div>
          </div>

          <div className={s.row}>
            <button type="button" className={s.button} onClick={() => setPressedPlay(!playing)}>{playing ? "Pause" : "Play"}</button>
            <button type="button" className={s.button} onClick={() => live.current?.seek(0)}>Back to the loop’s start</button>
          </div>
          <p className={s.readout} aria-live="off">
            {loopSeconds ? `One loop: ${loopSeconds} s. ` : "Speed 0: still. "}
            {readout}
          </p>
        </div>
      </section>

      <div className={s.gridHead}>
        <h2>All 27 looks</h2>
        <button type="button" className={s.button} onClick={() => setAnimateTiles(!tilesMove)}>
          {tilesMove ? "Stop the tiles" : "Play the tiles"}
        </button>
      </div>
      <ul className={s.grid}>
        {LOOKS.map((candidate) => (
          <LookTile key={candidate.id} look={candidate} phase={tilePhase} selected={candidate.id === look.id} />
        ))}
      </ul>
    </main>
  );
}

function Slider({ label, min, max, value, onChange }: { label: string; min: number; max: number; value: number; onChange: (value: number) => void }) {
  return (
    <label className={s.slider}>
      <span>{label}</span>
      <input type="range" min={min} max={max} step={0.01} value={value} onChange={(event) => onChange(Number(event.target.value))} />
      <output>{value.toFixed(2)}</output>
    </label>
  );
}

/** The tiles' phase: still at the loop's start, or moving at a gentle frame rate. */
function useTileClock(on: boolean) {
  const [phase, setPhase] = useState(0);
  useEffect(() => {
    if (!on) return;
    const step = (TILE_FRAME_MS / 1000) * 0.4 * (TAU / LOOP_SECONDS);
    const timer = setInterval(() => setPhase((p) => (p + step) % TAU), TILE_FRAME_MS);
    return () => clearInterval(timer);
  }, [on]);
  return on ? phase : 0;
}

function LookTile({ look, phase, selected }: { look: Look; phase: number; selected: boolean }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const design = useMemo(() => lookDesign(look), [look]);
  useEffect(() => {
    if (canvas.current) queueStill(design, canvas.current, phase);
  }, [design, phase]);
  return (
    <li>
      <button type="button" className={s.tile} aria-pressed={selected} onClick={() => (window.location.hash = look.id)} data-look={look.id}>
        <canvas ref={canvas} width={TILE_WIDTH} height={TILE_HEIGHT} style={cssStill(look.palette)} aria-hidden="true" />
        <span className={s.tileName}>{look.name}</span>
        <span className={s.tileMeta}>
          {look.extra ? look.extra.label : "Size, Warp and Speed"}
          {look.shapeAfter ? ` · Shape after @${look.shapeAfter.creator.handle}` : ""}
        </span>
      </button>
    </li>
  );
}
