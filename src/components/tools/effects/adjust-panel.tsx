"use client";

import { type KeyboardEvent as ReactKeyboardEvent, type PointerEvent as ReactPointerEvent, useRef, useState } from "react";
import { Eye, EyeOff, GripVertical, Layers, Paintbrush, RotateCcw, Trash2 } from "lucide-react";
import { BLENDS, type Layer, MASK_GRID, MASK_KINDS, MASK_LEVELS, MAX_LAYERS, EMPTY_PAINT, DEFAULT_MASK, isShown, moveLayer, removeLayer, resetLayer, setValue } from "@/features/tools/effects/design";
import { presetName } from "@/features/tools/effects/presets";
import { type EffectEntry, type EffectSetting, effectById } from "@/features/tools/effects/table";
import { Group, chooseRadio } from "../picker";
import styles from "../tools.module.css";
import { Choice, Fold, Slider, Toggle } from "./controls";
import type { EditorApi } from "./editor-api";
import { Tile } from "./pictures";
import { effectName, layerName } from "./presets-panel";
import fx from "./effects.module.css";

// The Adjust tab: your layers (up to four, top first; an effect or preset picked in the sidebar comes in on top, a
// preset's as its effect, with the work's settings and the preset's name under it), then the picked layer's effect
// settings, its tone, how it blends and where it shows. One Reset puts the effect's settings and tone back to its
// defaults.

/** Past this many settings, the rest fold under Advanced. */
const SHOWN_SETTINGS = 5;

export const blendName = (blend: Layer["blend"]) => BLENDS.find((b) => b.id === blend)?.label ?? "Normal";
/** A layer's blend, opacity and mask, said only when they aren't the plain ones. */
export function layerSummary(layer: Layer) {
  const parts = [
    layer.blend !== "source-over" ? blendName(layer.blend) : "",
    layer.opacity !== 1 ? `${Math.round(layer.opacity * 100)}%` : "",
    layer.mask.kind !== DEFAULT_MASK.kind ? `${MASK_KINDS.find((m) => m.id === layer.mask.kind)?.label} mask` : "",
  ];
  return parts.filter(Boolean).join(" · ");
}

/** One setting of an effect: a slider, a switch of up to three choices, a menu, or a word. */
function SettingControl({ setting, layer, api, effectName }: { setting: EffectSetting; layer: Layer; api: EditorApi; effectName: string }) {
  const value = layer.values[setting.key];
  if (setting.type === "number") {
    return (
      <Slider
        label={setting.label}
        name={`${effectName} ${setting.label.toLowerCase()}`}
        value={Number(value ?? setting.value)}
        min={setting.min}
        max={setting.max}
        step={setting.step}
        onLive={(v) => api.setLayer((l) => setValue(l, setting.key, v), true)}
        onCommit={api.commit}
      />
    );
  }
  if (setting.type === "choice") {
    return <Choice label={setting.label} name={`${effectName} ${setting.label.toLowerCase()}`} value={String(value ?? setting.value)} options={setting.options} onChange={(v) => api.setLayer((l) => setValue(l, setting.key, v))} />;
  }
  return (
    <label className={fx.wordField}>
      <span className={styles.fieldLabel}>{setting.label}</span>
      <input
        className={styles.hexField}
        value={String(value ?? "")}
        maxLength={setting.maxLength}
        spellCheck={false}
        onChange={(e) => api.setLayer((l) => setValue(l, setting.key, e.target.value), true)}
        onBlur={api.commit}
      />
    </label>
  );
}

/** The picked layer's effect: its kind first, five settings, then Advanced. Reset covers these and the tone. */
function EffectSettings({ layer, effect, api }: { layer: Layer; effect: EffectEntry; api: EditorApi }) {
  const shown = effect.settings.filter((s) => isShown(s.when, layer.values));
  const kind = shown.find((s) => s.key === effect.kind);
  const rest = shown.filter((s) => s !== kind);
  const first = rest.slice(0, SHOWN_SETTINGS);
  const more = rest.slice(SHOWN_SETTINGS);
  return (
    <Group
      title={effect.name}
      action={
        <button type="button" className={styles.headAction} aria-label={`Reset ${effect.name} to its defaults`} onClick={() => api.setLayer(resetLayer)}>
          <RotateCcw size={13} aria-hidden="true" />Reset
        </button>
      }
    >
      {kind ? <SettingControl setting={kind} layer={layer} api={api} effectName={effect.name} /> : null}
      {first.map((s) => <SettingControl key={s.key} setting={s} layer={layer} api={api} effectName={effect.name} />)}
      {more.length ? (
        <Fold label="Advanced" count={more.length}>
          {more.map((s) => <SettingControl key={s.key} setting={s} layer={layer} api={api} effectName={effect.name} />)}
        </Fold>
      ) : null}
    </Group>
  );
}

/** The tone pass around the effect: Contrast, Light and Invert before it; Grain, Glow, Chroma and Vignette after. */
function ToneSettings({ layer, effect, api }: { layer: Layer; effect: EffectEntry; api: EditorApi }) {
  const tone = layer.tone;
  const set = (patch: Partial<Layer["tone"]>, live?: boolean) => api.setLayer((l) => ({ ...l, tone: { ...l.tone, ...patch } }), live);
  const slider = (key: "contrast" | "light" | "grain" | "glow" | "chroma" | "vignette", label: string, min: number, max: number) => (
    <Slider key={key} label={label} name={`${effect.name} ${label.toLowerCase()}`} value={tone[key]} min={min} max={max} step={0.01} onLive={(v) => set({ [key]: v }, true)} onCommit={api.commit} />
  );
  return (
    <Group title="Tone">
      {slider("contrast", "Contrast", 0.5, 2)}
      {slider("light", "Light", -0.5, 0.5)}
      {effect.invert ? <Toggle label="Invert" checked={tone.invert} onChange={(invert) => set({ invert })} /> : null}
      <hr className={styles.groupRule} />
      {slider("grain", "Grain", 0, 1)}
      {slider("glow", "Glow", 0, 1)}
      {slider("chroma", "Chroma", 0, 1)}
      {slider("vignette", "Vignette", 0, 1)}
    </Group>
  );
}

/** Where the layer shows: everywhere, a fade, a spot, painted, or by the picture's tones; any of them inverted. */
function MaskSettings({ layer, api, painting, setPainting }: { layer: Layer; api: EditorApi; painting: { brush: number; erase: boolean }; setPainting: (p: { brush: number; erase: boolean }) => void }) {
  const { mask } = layer;
  const setMask = (patch: Partial<Layer["mask"]>, live?: boolean) => api.setLayer((l) => ({ ...l, mask: { ...l.mask, ...patch } }), live);
  const at = MASK_KINDS.findIndex((k) => k.id === mask.kind);
  return (
    <Group title="Mask">
      <div className={styles.segmented} role="radiogroup" aria-label="Mask" data-count={MASK_KINDS.length} onKeyDown={chooseRadio}>
        {MASK_KINDS.map((kind, i) => (
          <button key={kind.id} type="button" role="radio" aria-checked={mask.kind === kind.id} tabIndex={i === at ? 0 : -1} onClick={() => setMask({ kind: kind.id })}>{kind.label}</button>
        ))}
      </div>
      {mask.kind === "fade" ? (
        <>
          <Slider label="Angle" value={mask.fade.angle} min={0} max={360} step={1} unit="°" onLive={(v) => setMask({ fade: { ...mask.fade, angle: v } }, true)} onCommit={api.commit} />
          <Slider label="Position" value={mask.fade.at} min={0} max={1} step={0.01} onLive={(v) => setMask({ fade: { ...mask.fade, at: v } }, true)} onCommit={api.commit} />
          <Slider label="Softness" value={mask.fade.soft} min={0} max={1} step={0.01} onLive={(v) => setMask({ fade: { ...mask.fade, soft: v } }, true)} onCommit={api.commit} />
        </>
      ) : null}
      {mask.kind === "spot" ? (
        <>
          <Slider label="Size" value={mask.spot.r} min={0.02} max={1} step={0.01} onLive={(v) => setMask({ spot: { ...mask.spot, r: v } }, true)} onCommit={api.commit} />
          <Slider label="Softness" value={mask.spot.soft} min={0} max={1} step={0.01} onLive={(v) => setMask({ spot: { ...mask.spot, soft: v } }, true)} onCommit={api.commit} />
          <p className={styles.note}>Drag on the picture to place it.</p>
        </>
      ) : null}
      {mask.kind === "paint" ? (
        <>
          <div className={styles.segmented} role="radiogroup" aria-label="Brush" data-count={2} onKeyDown={chooseRadio}>
            <button type="button" role="radio" aria-checked={!painting.erase} tabIndex={painting.erase ? -1 : 0} onClick={() => setPainting({ ...painting, erase: false })}><Paintbrush size={13} aria-hidden="true" />Paint</button>
            <button type="button" role="radio" aria-checked={painting.erase} tabIndex={painting.erase ? 0 : -1} onClick={() => setPainting({ ...painting, erase: true })}>Erase</button>
          </div>
          <Slider label="Brush" value={painting.brush} min={0.02} max={0.3} step={0.01} onLive={(v) => setPainting({ ...painting, brush: v })} onCommit={() => undefined} />
          <div className={styles.actionRow}>
            <button type="button" className={styles.textButton} onClick={() => setMask({ paint: (MASK_LEVELS - 1).toString(16).repeat(MASK_GRID * MASK_GRID) })}>Fill</button>
            <button type="button" className={styles.textButton} onClick={() => setMask({ paint: EMPTY_PAINT })}>Clear</button>
          </div>
          <p className={styles.note}>Paint on the picture.</p>
        </>
      ) : null}
      {mask.kind === "tone" ? (
        <>
          <Choice label="Tones" value={mask.tone.band} options={[{ value: "shadows", label: "Shadows" }, { value: "mids", label: "Mids" }, { value: "highlights", label: "Highlights" }]} onChange={(band) => setMask({ tone: { ...mask.tone, band: band as Layer["mask"]["tone"]["band"] } })} />
          <Slider label="Width" value={mask.tone.w} min={0.05} max={1} step={0.01} onLive={(v) => setMask({ tone: { ...mask.tone, w: v } }, true)} onCommit={api.commit} />
          <Slider label="Softness" value={mask.tone.soft} min={0} max={1} step={0.01} onLive={(v) => setMask({ tone: { ...mask.tone, soft: v } }, true)} onCommit={api.commit} />
        </>
      ) : null}
      {/* Invert only means something with a mask; a layer inverted without one (it hides) can still turn it off. */}
      {mask.kind !== "none" || mask.invert ? (
        <>
          <hr className={styles.groupRule} />
          <Toggle label="Invert" checked={mask.invert} onChange={(invert) => setMask({ invert })} />
        </>
      ) : null}
    </Group>
  );
}

type Props = {
  api: EditorApi;
  /** The layer just added from the sidebar, ringed for a few seconds; else null. */
  fresh: string | null;
  painting: { brush: number; erase: boolean };
  setPainting: (p: { brush: number; erase: boolean }) => void;
};

/** The Adjust tab: the layers, then the picked layer's effect, tone, blend and mask. */
export function AdjustPanel({ api, fresh, painting, setPainting }: Props) {
  const { design, layer: picked } = api;
  const list = useRef<HTMLOListElement>(null);
  const [dragging, setDragging] = useState<{ id: string; over: number } | null>(null);
  const top = [...design.layers].reverse();
  const effect = picked ? effectById(picked.effect) : undefined;

  const remove = (layer: Layer) => {
    const before = design;
    api.set(removeLayer(design, layer.id));
    if (picked?.id === layer.id) {
      const rest = design.layers.filter((l) => l.id !== layer.id);
      api.pickLayer(rest.at(-1)?.id ?? null);
    }
    api.say(`Removed ${layerName(layer)}`, () => {
      api.set(before);
      api.pickLayer(layer.id);
    });
  };
  const onRowKey = (event: ReactKeyboardEvent<HTMLElement>, layer: Layer) => {
    if (!event.altKey || (event.key !== "ArrowUp" && event.key !== "ArrowDown")) return;
    event.preventDefault();
    api.set(moveLayer(design, layer.id, event.key === "ArrowUp" ? 1 : -1));
    requestAnimationFrame(() => list.current?.querySelector<HTMLElement>(`[data-layer="${layer.id}"] button`)?.focus());
  };
  // Dragging a row by its grip: the row it is over is where it lands.
  const rowAt = (clientY: number) => {
    const rows = [...(list.current?.querySelectorAll<HTMLElement>("li") ?? [])];
    const i = rows.findIndex((row) => clientY < row.getBoundingClientRect().top + row.offsetHeight / 2);
    return i < 0 ? rows.length - 1 : i;
  };
  const startDrag = (event: ReactPointerEvent<HTMLElement>, layer: Layer) => {
    event.currentTarget.setPointerCapture(event.pointerId);
    setDragging({ id: layer.id, over: top.findIndex((l) => l.id === layer.id) });
  };
  const moveDrag = (event: ReactPointerEvent<HTMLElement>) => {
    if (!dragging) return;
    const over = rowAt(event.clientY);
    if (over !== dragging.over) setDragging({ ...dragging, over });
  };
  const endDrag = () => {
    if (!dragging) return;
    const from = top.findIndex((l) => l.id === dragging.id);
    // the list shows the top first; the stack is bottom first
    if (from >= 0 && dragging.over !== from) api.set(moveLayer(design, dragging.id, from - dragging.over));
    setDragging(null);
  };

  return (
    <>
      <Group title="Layers">
        {design.layers.length ? (
          <ol ref={list} className={fx.layerList} data-single={design.layers.length === 1 || undefined} aria-label="Layers, top first. Alt and the arrow keys move the focused one.">
            {top.map((layer, i) => {
              // the row says its effect, with its preset's name (if it came from one) before its blend, opacity and mask
              const name = layerName(layer);
              const detail = [presetName(layer.preset), layerSummary(layer)].filter(Boolean).join(" · ");
              const isPicked = picked?.id === layer.id;
              return (
                <li key={layer.id} data-layer={layer.id} data-picked={isPicked || undefined} data-fresh={fresh === layer.id || undefined} data-hidden={layer.hidden || undefined} data-drop={dragging && dragging.id !== layer.id && dragging.over === i ? "true" : undefined} data-lifted={dragging?.id === layer.id || undefined}>
                  <span
                    className={fx.grip}
                    aria-hidden="true"
                    onPointerDown={(e) => startDrag(e, layer)}
                    onPointerMove={moveDrag}
                    onPointerUp={endDrag}
                    onPointerCancel={() => setDragging(null)}
                  >
                    <GripVertical size={14} />
                  </span>
                  <button type="button" className={fx.layerPick} aria-pressed={isPicked} onClick={() => api.pickLayer(layer.id)} onKeyDown={(e) => onRowKey(e, layer)}>
                    <Tile picture={api.tilePicture} layers={[{ ...layer, hidden: false, mask: { ...layer.mask, kind: "none", invert: false }, blend: "source-over", opacity: 1 }]} className={fx.layerThumb} width={44} height={32} />
                    <span className={fx.layerText}>
                      <b>{effectName(layer)}</b>
                      {detail ? <span>{detail}</span> : null}
                    </span>
                  </button>
                  <button type="button" className={styles.iconButton} aria-pressed={layer.hidden} aria-label={layer.hidden ? `Show ${name}` : `Hide ${name}`} data-tip={layer.hidden ? "Show" : "Hide"} data-tip-side="bottom-end" onClick={() => api.set({ ...design, layers: design.layers.map((l) => (l.id === layer.id ? { ...l, hidden: !l.hidden } : l)) })}>
                    {layer.hidden ? <EyeOff size={15} aria-hidden="true" /> : <Eye size={15} aria-hidden="true" />}
                  </button>
                  <button type="button" className={styles.iconButton} aria-label={`Delete ${name}`} data-tip="Delete" data-tip-side="bottom-end" onClick={() => remove(layer)}>
                    <Trash2 size={15} aria-hidden="true" />
                  </button>
                </li>
              );
            })}
          </ol>
        ) : (
          <div className={fx.noEffect}>
            <span className={fx.noEffectIcon} aria-hidden="true"><Layers size={18} strokeWidth={1.75} /></span>
            <p><b>No effect</b></p>
          </div>
        )}
        {design.layers.length >= MAX_LAYERS ? <p className={styles.note}>Up to {MAX_LAYERS} layers.</p> : null}
      </Group>
      {picked && effect ? (
        <>
          <EffectSettings layer={picked} effect={effect} api={api} />
          <ToneSettings layer={picked} effect={effect} api={api} />
          <Group title="Layer">
            <Choice label="Blend" value={picked.blend} options={BLENDS.map((b) => ({ value: b.id, label: b.label }))} onChange={(blend) => api.setLayer((l) => ({ ...l, blend: blend as Layer["blend"] }))} />
            <Slider label="Opacity" value={Math.round(picked.opacity * 100)} min={0} max={100} step={1} unit="%" onLive={(v) => api.setLayer((l) => ({ ...l, opacity: v / 100 }), true)} onCommit={api.commit} />
          </Group>
          <MaskSettings layer={picked} api={api} painting={painting} setPainting={setPainting} />
        </>
      ) : null}
    </>
  );
}
