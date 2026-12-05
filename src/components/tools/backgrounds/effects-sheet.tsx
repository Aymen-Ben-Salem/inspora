"use client";

import type { RefObject } from "react";
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import Link from "next/link";
import {
  EFFECTS, EFFECT_GROUPS, EFFECT_MENU, effectDefaults, effectTileSetting, isEffectId,
  type EffectId, type EffectModule, type EffectSetting,
} from "@/features/tools/backgrounds/effects";
import { IMPROVED_EFFECTS, IMPROVED_NOTES, isImproved } from "@/features/tools/backgrounds/effects/improved";
import { LOOKS, isLookId, lookById, type LookId } from "@/features/tools/backgrounds/looks";
import { LOOP_SECONDS, lookDesign, queueStill, type BackgroundDesign } from "@/features/tools/backgrounds/renderer";
import { LiveCanvas, cssStill, type LiveCanvasHandle } from "./live-canvas";
import own from "./effects-sheet.module.css";
import s from "./looks-sheet.module.css";

// The team's contact sheet for ticket 04 (Preview only): the 29 effects drawn by the real renderer on one sample
// look, as the effect picker's tiles (texture effects magnified), and the sample large with a stack of effects to
// try. The address keeps the look and the stack (#look=drift&fx=rain,grain), so a stack can be linked. The
// Improved tab (ticket 11) is the same sheet drawn with improved versions of four effects, for the team to compare.

export type EffectsVersion = "current" | "improved";

const VERSIONS: Record<EffectsVersion, { name: string; path: string; effects: readonly EffectModule[] }> = {
  current: { name: "Current", path: "/tools/backgrounds/dev/effects", effects: EFFECTS },
  improved: { name: "Improved", path: "/tools/backgrounds/dev/effects/improved", effects: IMPROVED_EFFECTS },
};

type Shown = { look: LookId; stack: EffectId[] };
type Settings = Partial<Record<EffectId, EffectSetting>>;
/** What the Improved tab draws its tiles on: a look, or the large picture's look. */
type TilesOn = LookId | "picture";

/** Who reads the address's hash: told on a hash change, and when a tab shows (see the sheet's first effect). */
const hashListeners = new Set<() => void>();
const onHash = (change: () => void) => {
  hashListeners.add(change);
  window.addEventListener("hashchange", change);
  return () => {
    hashListeners.delete(change);
    window.removeEventListener("hashchange", change);
  };
};
// Next 16.2 can repeat the hash when it shows a route it has kept (its cached address, hash and all, then the new
// hash): the last one is the address's own.
const readHash = (): string => window.location.hash.split("#").pop() ?? "";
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

/**
 * What the Current and Improved tabs share besides the look and stack in the address, so switching tabs keeps the
 * picture: one state for both, kept while the site stays open in the browser tab (a reload starts afresh). Next
 * may keep the tab you leave on the page, hidden, and show it again as it was: it reads this state too.
 */
type SheetState = { speed: number; mirror: [boolean, boolean]; settings: Settings; pressedPlay: boolean | null; tilesOn: TilesOn };
const START: SheetState = {
  speed: 0.4,
  mirror: [false, false],
  settings: {},
  pressedPlay: null, // null until someone presses play or pause
  tilesOn: "eclipse", // a ring of light with a glow on a mid-dark ground: lens and light effects read on it
};
let sheetState = START;
const sheetListeners = new Set<() => void>();
const onSheetState = (change: () => void) => {
  sheetListeners.add(change);
  return () => {
    sheetListeners.delete(change);
  };
};
const readSheetState = () => sheetState;
const startState = () => START;
function updateSheet(patch: (state: SheetState) => Partial<SheetState>) {
  sheetState = { ...sheetState, ...patch(sheetState) };
  for (const change of sheetListeners) change();
}
/** Where the picture was in the loop when a tab was switched: the other tab picks up there. */
let switchedAt: number | null = null;

export function EffectsSheet({ version = "current" }: { version?: EffectsVersion }) {
  const effects = VERSIONS[version].effects;
  const hash = useSyncExternalStore(onHash, readHash, () => "");
  const shown = useMemo(() => parse(hash), [hash]);
  const look = lookById(shown.look);
  const reducedMotion = useSyncExternalStore(onMotionSetting, prefersReducedMotion, () => false);
  const { speed, mirror, settings, pressedPlay, tilesOn } = useSyncExternalStore(onSheetState, readSheetState, startState);
  const playing = pressedPlay ?? !reducedMotion;
  const tileLook = version === "improved" && tilesOn !== "picture" ? lookById(tilesOn) : look;
  const settingFor = (effect: EffectModule) => settings[effect.id as EffectId] ?? effectDefaults(effect, look.palette);
  const stack = effects.filter((effect) => shown.stack.includes(effect.id as EffectId)); // in the order they stack
  const menu = EFFECT_MENU.map((id) => effects.find((effect) => effect.id === id)!);
  // the React Compiler keeps this the same object until one of its inputs changes
  const design: BackgroundDesign = { ...lookDesign(look, speed), mirror, effects: stack.map(settingFor) };
  const change = (effect: EffectModule, patch: Partial<EffectSetting>) => updateSheet((state) => ({ settings: { ...state.settings, [effect.id]: { ...settingFor(effect), ...patch } } }));
  const toggle = (id: EffectId) => show({ look: look.id, stack: shown.stack.includes(id) ? shown.stack.filter((on) => on !== id) : [...shown.stack, id] });

  const live = useRef<LiveCanvasHandle>(null);
  const picture = useRef<HTMLDivElement>(null);
  const loopSeconds = speed > 0 ? Math.round(LOOP_SECONDS / speed) : null;
  const switchTabs = () => {
    switchedAt = live.current?.stats()?.phase ?? null;
  };

  // Arriving from the other tab, or shown again: the address loses a hash Next repeated; a tab Next kept hidden reads
  // the address afresh (it can miss a change made while it was hidden); the picture picks up at the moment it
  // showed on the other tab.
  useEffect(() => {
    if (window.location.hash.indexOf("#", 1) > 0) window.history.replaceState(null, "", `#${readHash()}`);
    for (const change of hashListeners) change();
    if (switchedAt === null) return;
    live.current?.seek(switchedAt);
    switchedAt = null;
  }, []);

  return (
    <main className={s.sheet}>
      <header className={s.head}>
        <div className={own.title}>
          <h1>{version === "improved" ? "Effects, improved" : "Effects"}</h1>
          <nav className={own.tabs} aria-label="Versions of the effects">
            {(Object.keys(VERSIONS) as EffectsVersion[]).map((key) => (
              <Link
                key={key}
                href={{ pathname: VERSIONS[key].path, hash: hash || undefined }}
                scroll={false}
                aria-current={key === version ? "page" : undefined}
                onClick={switchTabs}
              >
                {VERSIONS[key].name}
              </Link>
            ))}
          </nav>
        </div>
        {version === "improved" ? (
          <p>
            Preview only, for the team. The same 29 effects, with new versions of Bloom, Halation, Mercury and Halftone (marked Improved) to compare
            with the Current tab. Both tabs take the same settings and links, and switching tabs keeps the look, stack, settings and moment in the
            loop, so you can flip between them on one picture. The tiles show a sample with more structure, so lens effects read: change it under
            Tiles on.
          </p>
        ) : (
          <p>
            Preview only, for the team. The 29 effects drawn by the real renderer (ticket 04) on one sample look, each as its picker tile shows it:
            texture effects as a magnified patch. Pick tiles to stack effects on the large picture; they stack in a fixed order whatever order you
            pick them in.
          </p>
        )}
      </header>

      <section className={s.stage} aria-label={`${look.name} with ${stack.length ? stack.map((effect) => effect.name).join(", ") : "no effects"}, live`}>
        <div ref={picture} className={s.picture} data-look={look.id} data-effects={stack.map((effect) => effect.id).join(",")}>
          <LiveCanvas design={design} playing={playing} className={s.live} effects={effects} handle={live} />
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
            {version === "improved" ? (
              <label className={own.select}>
                <span>Tiles on</span>
                <select value={tilesOn} onChange={(event) => updateSheet(() => ({ tilesOn: event.target.value as TilesOn }))}>
                  <option value="picture">The picture’s look</option>
                  {LOOKS.map((candidate) => (
                    <option key={candidate.id} value={candidate.id}>{candidate.name}</option>
                  ))}
                </select>
              </label>
            ) : null}
            <Slider label="Speed" min={0} max={2} value={speed} onChange={(value) => updateSheet(() => ({ speed: value }))} />
            <div className={s.row}>
              <button type="button" className={s.button} aria-pressed={mirror[0]} onClick={() => updateSheet(() => ({ mirror: [!mirror[0], mirror[1]] }))}>Mirror left–right</button>
              <button type="button" className={s.button} aria-pressed={mirror[1]} onClick={() => updateSheet(() => ({ mirror: [mirror[0], !mirror[1]] }))}>Mirror top–bottom</button>
            </div>
          </div>

          <div className={s.group}>
            <h3>Your stack{stack.length ? ` · ${stack.length}` : ""}</h3>
            {stack.length ? null : <p className={s.readout}>No effects yet: pick a tile below.</p>}
            {stack.map((effect) => (
              <StackRow
                key={effect.id}
                effect={effect}
                improved={version === "improved" && isImproved(effect.id)}
                setting={settingFor(effect)}
                onChange={(patch) => change(effect, patch)}
                onRemove={() => toggle(effect.id as EffectId)}
              />
            ))}
            {stack.length ? (
              <div className={s.row}>
                <button type="button" className={s.button} onClick={() => show({ look: look.id, stack: [] })}>Clear</button>
              </div>
            ) : null}
          </div>

          <div className={s.row}>
            <button type="button" className={s.button} onClick={() => updateSheet(() => ({ pressedPlay: !playing }))}>{playing ? "Pause" : "Play"}</button>
            <button type="button" className={s.button} onClick={() => live.current?.seek(0)}>Back to the loop’s start</button>
          </div>
          <Readout live={live} picture={picture} lead={loopSeconds ? `One loop: ${loopSeconds} s. ` : "Speed 0: still. "} />
        </div>
      </section>

      {EFFECT_GROUPS.map((group) => (
        <section key={group} className={own.group} aria-label={group}>
          <h2>{group}</h2>
          <ul className={own.tiles}>
            {menu.filter((effect) => effect.group === group).map((effect) => (
              <EffectTile
                key={effect.id}
                effect={effect}
                effects={effects}
                lookId={tileLook.id}
                note={version === "improved" ? IMPROVED_NOTES[effect.id as EffectId] : undefined}
                on={shown.stack.includes(effect.id as EffectId)}
                onToggle={() => toggle(effect.id as EffectId)}
              />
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

function StackRow({ effect, improved, setting, onChange, onRemove }: {
  effect: EffectModule;
  improved: boolean;
  setting: EffectSetting;
  onChange: (patch: Partial<EffectSetting>) => void;
  onRemove: () => void;
}) {
  return (
    <div className={own.stackRow} data-effect={effect.id}>
      <div className={own.stackHead}>
        <strong>
          {effect.name}
          {improved ? <span className={own.badge}>Improved</span> : null}
        </strong>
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

function EffectTile({ effect, effects, lookId, note, on, onToggle }: {
  effect: EffectModule;
  /** The effects list the still draws with. */
  effects: readonly EffectModule[];
  lookId: LookId;
  /** What changed, for an improved effect on the Improved tab. */
  note?: string;
  on: boolean;
  onToggle: () => void;
}) {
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
    queueStill(design, node, TILE_PHASE, { scale: 3, loupe: effect.loupe, effects });
  }, [effect, effects, look]);
  return (
    <li>
      <button type="button" className={s.tile} aria-pressed={on} onClick={onToggle} data-effect={effect.id} data-improved={note ? "" : undefined}>
        <canvas ref={canvas} width={TILE.width} height={TILE.height} style={cssStill(look.palette)} aria-hidden="true" />
        <span className={s.tileName}>
          {effect.name}
          {note ? <span className={own.badge}>Improved</span> : null}
        </span>
        <span className={s.tileMeta}>
          {[effect.a.label, effect.b?.label, ...effect.modes.map((mode) => mode.label)].filter(Boolean).join(", ")}
          {effect.loupe ? " · magnified" : ""}
        </span>
        {note ? <span className={own.note}>{note}</span> : null}
      </button>
    </li>
  );
}
