"use client";

import type { RefObject } from "react";
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import {
  EFFECTS, EFFECT_GROUPS, EFFECT_MENU, effectById, effectDefaults, effectTileSetting, isEffectId,
  type EffectId, type EffectModule, type EffectSetting,
} from "@/features/tools/backgrounds/effects";
import { LOOKS, isLookId, lookById, type LookId } from "@/features/tools/backgrounds/looks";
import { LOOP_SECONDS, lookDesign, queueStill, type BackgroundDesign } from "@/features/tools/backgrounds/renderer";
import { LiveCanvas, cssStill, type LiveCanvasHandle } from "./live-canvas";
import own from "./effects-sheet.module.css";
import s from "./looks-sheet.module.css";

// The team's contact sheet for ticket 04 (Preview only): the 29 effects drawn by the real renderer on a sample
// look, as the effect picker's tiles (texture effects magnified), and a sample large with a stack of effects to
// try. The address keeps the look and the stack (#look=drift&fx=rain,grain), so a stack can be linked.

type Shown = { look: LookId; stack: EffectId[] };
/** What the tiles are drawn on: a look, or the large picture's look. */
type TilesOn = LookId | "picture";

const onHash = (change: () => void) => {
  window.addEventListener("hashchange", change);
  return () => window.removeEventListener("hashchange", change);
};
const readHash = (): string => window.location.hash.slice(1);
function parse(hash: string): Shown {
  const params = new URLSearchParams(hash);
  const look = params.get("look") ?? "";
  const stack = (params.get("fx") ?? "").split(",").filter(isEffectId);
  return { look: isLookId(look) ? look : "drift", stack: [...new Set(stack)] };
}
function show({ look, stack }: Shown) {
  window.location.hash = `look=${look}${stack.length ? `&fx=${stack.join(",")}` : ""}`;
}

const onMotionSetting = (change: () => void) => {
  const query = window.matchMedia("(prefers-reduced-motion: reduce)");
  query.addEventListener("change", change);
  return () => query.removeEventListener("change", change);
};
const prefersReducedMotion = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;

/** The picker's tiles: 204 x 136 CSS pixels, drawn at up to twice that for a sharp screen. */
const TILE = { width: 204, height: 136 };
/** The moment the tiles show: Scan's line is mid-frame there. */
const TILE_PHASE = 0.6;

export function EffectsSheet() {
  const hash = useSyncExternalStore(onHash, readHash, () => "");
  const shown = useMemo(() => parse(hash), [hash]);
  const look = lookById(shown.look);
  const reducedMotion = useSyncExternalStore(onMotionSetting, prefersReducedMotion, () => false);
  const [pressedPlay, setPressedPlay] = useState<boolean | null>(null);
  const playing = pressedPlay ?? !reducedMotion;
  const [speed, setSpeed] = useState(0.4);
  const [mirror, setMirror] = useState<[boolean, boolean]>([false, false]);
  const [settings, setSettings] = useState<Partial<Record<EffectId, EffectSetting>>>({});
  // a ring of light with a glow on a mid-dark ground: lens and light effects read on it
  const [tilesOn, setTilesOn] = useState<TilesOn>("eclipse");
  const tileLook = tilesOn === "picture" ? look : lookById(tilesOn);
  const settingFor = (effect: EffectModule) => settings[effect.id as EffectId] ?? effectDefaults(effect, look.palette);
  const stack = EFFECTS.filter((effect) => shown.stack.includes(effect.id as EffectId)); // in the order they stack
  // the React Compiler keeps this the same object until one of its inputs changes
  const design: BackgroundDesign = { ...lookDesign(look, speed), mirror, effects: stack.map(settingFor) };
  const change = (effect: EffectModule, patch: Partial<EffectSetting>) => setSettings((all) => ({ ...all, [effect.id]: { ...settingFor(effect), ...patch } }));
  const toggle = (id: EffectId) => show({ look: look.id, stack: shown.stack.includes(id) ? shown.stack.filter((on) => on !== id) : [...shown.stack, id] });

  const live = useRef<LiveCanvasHandle>(null);
  const picture = useRef<HTMLDivElement>(null);
  const loopSeconds = speed > 0 ? Math.round(LOOP_SECONDS / speed) : null;

  return (
    <main className={s.sheet}>
      <header className={s.head}>
        <h1>Effects</h1>
        <p>
          Preview only, for the team. The 29 effects drawn by the real renderer (ticket 04), each as its picker tile shows it: texture effects as
          a magnified patch. The tiles show Eclipse, where lens and light effects read (Tiles on changes it). Pick tiles to stack effects on the
          large picture; they stack in a fixed order whatever order you pick them in.
        </p>
      </header>

      <section className={s.stage} aria-label={`${look.name} with ${stack.length ? stack.map((effect) => effect.name).join(", ") : "no effects"}, live`}>
        <div ref={picture} className={s.picture} data-look={look.id} data-effects={stack.map((effect) => effect.id).join(",")}>
          <LiveCanvas design={design} playing={playing} className={s.live} handle={live} />
        </div>

        <div className={s.controls}>
          <div className={s.group}>
            <h3>Sample</h3>
            <label className={own.select}>
              <span>Look</span>
              <select value={look.id} onChange={(event) => show({ look: event.target.value as LookId, stack: shown.stack })}>
                {LOOKS.map((candidate) => (
                  <option key={candidate.id} value={candidate.id}>{candidate.name}</option>
                ))}
              </select>
            </label>
            <label className={own.select}>
              <span>Tiles on</span>
              <select value={tilesOn} onChange={(event) => setTilesOn(event.target.value as TilesOn)}>
                <option value="picture">The picture’s look</option>
                {LOOKS.map((candidate) => (
                  <option key={candidate.id} value={candidate.id}>{candidate.name}</option>
                ))}
              </select>
            </label>
            <Slider label="Speed" min={0} max={2} value={speed} onChange={setSpeed} />
            <div className={s.row}>
              <button type="button" className={s.button} aria-pressed={mirror[0]} onClick={() => setMirror([!mirror[0], mirror[1]])}>Mirror left–right</button>
              <button type="button" className={s.button} aria-pressed={mirror[1]} onClick={() => setMirror([mirror[0], !mirror[1]])}>Mirror top–bottom</button>
            </div>
          </div>

          <div className={s.group}>
            <h3>Your stack{stack.length ? ` · ${stack.length}` : ""}</h3>
            {stack.length ? null : <p className={s.readout}>No effects yet: pick a tile below.</p>}
            {stack.map((effect) => (
              <StackRow key={effect.id} effect={effect} setting={settingFor(effect)} onChange={(patch) => change(effect, patch)} onRemove={() => toggle(effect.id as EffectId)} />
            ))}
            {stack.length ? (
              <div className={s.row}>
                <button type="button" className={s.button} onClick={() => show({ look: look.id, stack: [] })}>Clear</button>
              </div>
            ) : null}
          </div>

          <div className={s.row}>
            <button type="button" className={s.button} onClick={() => setPressedPlay(!playing)}>{playing ? "Pause" : "Play"}</button>
            <button type="button" className={s.button} onClick={() => live.current?.seek(0)}>Back to the loop’s start</button>
          </div>
          <Readout live={live} picture={picture} lead={loopSeconds ? `One loop: ${loopSeconds} s. ` : "Speed 0: still. "} />
        </div>
      </section>

      {EFFECT_GROUPS.map((group) => (
        <section key={group} className={own.group} aria-label={group}>
          <h2>{group}</h2>
          <ul className={own.tiles}>
            {EFFECT_MENU.filter((id) => effectById(id)!.group === group).map((id) => (
              <EffectTile key={id} effect={effectById(id)!} lookId={tileLook.id} on={shown.stack.includes(id)} onToggle={() => toggle(id)} />
            ))}
          </ul>
        </section>
      ))}
    </main>
  );
}

/** The stage's frame rate and size, twice a second; kept apart so the sheet doesn't render again with it. */
function Readout({ live, picture, lead }: { live: RefObject<LiveCanvasHandle | null>; picture: RefObject<HTMLDivElement | null>; lead: string }) {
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
  }, [live, picture]);
  return (
    <p className={s.readout} aria-live="off">
      {lead}
      {readout}
    </p>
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

function StackRow({ effect, setting, onChange, onRemove }: {
  effect: EffectModule;
  setting: EffectSetting;
  onChange: (patch: Partial<EffectSetting>) => void;
  onRemove: () => void;
}) {
  return (
    <div className={own.stackRow} data-effect={effect.id}>
      <div className={own.stackHead}>
        <strong>{effect.name}</strong>
        <button type="button" className={s.button} onClick={onRemove} aria-label={`Remove ${effect.name}`}>Remove</button>
      </div>
      <Slider label={effect.a.label} min={0} max={1} value={setting.a} onChange={(a) => onChange({ a })} />
      {effect.b ? <Slider label={effect.b.label} min={0} max={1} value={setting.b} onChange={(b) => onChange({ b })} /> : null}
      {effect.modes.map((mode, m) => (
        <div key={mode.label} className={s.row} role="group" aria-label={mode.label}>
          <span className={own.modeLabel}>{mode.label}</span>
          {mode.options.map((option, i) => (
            <button
              key={option}
              type="button"
              className={s.button}
              aria-pressed={(setting.modes[m] ?? 0) === i}
              onClick={() => onChange({ modes: setting.modes.map((value, k) => (k === m ? i : value)) })}
            >
              {option}
            </button>
          ))}
        </div>
      ))}
    </div>
  );
}

function EffectTile({ effect, lookId, on, onToggle }: { effect: EffectModule; lookId: LookId; on: boolean; onToggle: () => void }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const look = lookById(lookId);
  useEffect(() => {
    const node = canvas.current;
    if (!node) return;
    const dpr = Math.min(2, Math.max(1, window.devicePixelRatio || 1));
    node.width = Math.round(TILE.width * dpr);
    node.height = Math.round(TILE.height * dpr);
    // the sample framed as the look tiles are (no centre, no mirror), with only this effect, turned up if quiet
    const design: BackgroundDesign = { ...lookDesign(look, 0), effects: [effectTileSetting(effect, look.palette)] };
    queueStill(design, node, TILE_PHASE, { scale: 3, loupe: effect.loupe });
  }, [effect, look]);
  return (
    <li>
      <button type="button" className={s.tile} aria-pressed={on} onClick={onToggle} data-effect={effect.id}>
        <canvas ref={canvas} width={TILE.width} height={TILE.height} style={cssStill(look.palette)} aria-hidden="true" />
        <span className={s.tileName}>{effect.name}</span>
        <span className={s.tileMeta}>
          {[effect.a.label, effect.b?.label, ...effect.modes.map((mode) => mode.label)].filter(Boolean).join(", ")}
          {effect.loupe ? " · magnified" : ""}
        </span>
      </button>
    </li>
  );
}
