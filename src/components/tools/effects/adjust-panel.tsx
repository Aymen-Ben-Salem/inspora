"use client";

import { type KeyboardEvent as ReactKeyboardEvent, type PointerEvent as ReactPointerEvent, useRef, useState } from "react";
import { Eye, EyeOff, GripVertical, Layers, Paintbrush, RotateCcw, Trash2 } from "lucide-react";
import { BLENDS, type Layer, MASK_GRID, MASK_KINDS, MASK_LEVELS, MAX_LAYERS, EMPTY_PAINT, DEFAULT_MASK, startingLook } from "@/features/tools/effects/design";
import { applyChange } from "@/features/tools/effects/editor-state";
import { type LayerValues, presetName } from "@/features/tools/effects/presets";
import { type SettingControl, settingsForm } from "@/features/tools/effects/settings-form";
import { type EffectEntry, type Tone, effectById } from "@/features/tools/effects/table";
import { useApple } from "../keys";
import { Group, chooseRadio } from "../picker";
import styles from "../tools.module.css";
import { Choice, Fold, Slider, Toggle, WordField } from "./controls";
import type { EditorApi } from "./editor-api";
import { Tile } from "./tiles";
import { layerName } from "@/features/tools/effects/presets";
import { effectName } from "./presets-panel";
import { focusSoon } from "./focus";
import fx from "./effects.module.css";

// The Adjust tab: your layers (up to four, top first; an effect or preset picked in the sidebar comes in on top, a
// preset's as its effect, with the work's settings and the preset's name under it), then the picked layer's effect
// settings, made from the effect's own description (settings-form.ts), its tone, how it blends and where it shows.
// One Reset puts the effect's settings and tone back to its defaults, or a preset's layer back to the preset's.

/** What a press on the picture does while a layer's mask is painted: paint, erase, or move the picture. */
export type PaintMode = "paint" | "erase" | "move";
export type Painting = { brush: number; mode: PaintMode };
/** The brush a visit starts with: a radius of 8% of the frame's long side, painting. */
export const PAINTING_START: Painting = { brush: 0.08, mode: "paint" };
/** The largest brush, as in his build. */
const BRUSH_MAX = 0.4;
const PAINT_MODES: { id: PaintMode; label: string }[] = [
  { id: "paint", label: "Paint" },
  { id: "erase", label: "Erase" },
  { id: "move", label: "Move" },
];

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

/**
 * One setting of an effect, as its description makes it: a slider, a switch of up to three choices, a menu, or a word.
 * Two taps on a slider put back its value in `base` (the preset's, else the effect's); a menu's rows are tried on the
 * stage while the mouse is on them.
 */
function Setting({ control, layer, base, api, effectName }: { control: SettingControl; layer: Layer; base: LayerValues; api: EditorApi; effectName: string }) {
  const { setting, tip } = control;
  const value = layer.values[setting.key];
  const name = `${effectName} ${setting.label.toLowerCase()}`;
  const set = (v: number | string, live?: boolean) => api.change({ kind: "value", layer: layer.id, key: setting.key, value: v }, live);
  if (control.control === "slider") {
    const { min, max, step } = control.setting;
    const reset = Number(base[setting.key] ?? setting.value);
    return <Slider label={setting.label} name={name} tip={tip} value={Number(value ?? setting.value)} min={min} max={max} step={step} reset={reset} onLive={(v) => set(v, true)} onCommit={api.commit} />;
  }
  if (control.control === "word") {
    return <WordField label={setting.label} name={name} tip={tip} value={String(value ?? "")} maxLength={control.setting.maxLength} onLive={(v) => set(v, true)} onCommit={api.commit} />;
  }
  const preview = (v: string) => api.tryOn(control.options.find((o) => o.value === v)?.label ?? v, applyChange(api.design, { kind: "value", layer: layer.id, key: setting.key, value: v }));
  return <Choice label={setting.label} name={name} tip={tip} value={String(value ?? setting.value)} options={control.options} menu={control.control === "menu"} onChange={(v) => set(v)} onPreview={preview} onPreviewEnd={api.leaveTrial} />;
}

/** The picked layer's effect: its kind first, five settings, then Advanced. Reset covers these and the tone. */
function EffectSettings({ layer, effect, api }: { layer: Layer; effect: EffectEntry; api: EditorApi }) {
  const form = settingsForm(effect, layer.values);
  const base = startingLook(layer).values;
  const item = (control: SettingControl) => <Setting key={control.setting.key} control={control} layer={layer} base={base} api={api} effectName={effect.name} />;
  // a preset's layer goes back to the preset's settings, keeping its colours
  const to = presetName(layer.preset);
  return (
    <Group
      title={effect.name}
      action={
        <button type="button" className={styles.headAction} aria-label={to ? `Reset ${effect.name} to ${to}` : `Reset ${effect.name} to its defaults`} onClick={() => api.change({ kind: "reset", layer: layer.id })}>
          <RotateCcw size={13} aria-hidden="true" />Reset
        </button>
      }
    >
      {form.kind ? item(form.kind) : null}
      {form.shown.map(item)}
      {form.advanced.length ? (
        <Fold label="Advanced" count={form.advanced.length}>
          {form.advanced.map(item)}
        </Fold>
      ) : null}
      {effect.credit ? <p className={styles.note}>{effect.credit}</p> : null}
    </Group>
  );
}

/** The tone pass around the effect: Contrast, Light and Invert before it; Grain, Glow, Chroma and Vignette after. */
function ToneSettings({ layer, effect, api }: { layer: Layer; effect: EffectEntry; api: EditorApi }) {
  const tone = layer.tone;
  const base = startingLook(layer).tone;
  const set = (patch: Partial<Tone>, live?: boolean) => api.change({ kind: "tone", layer: layer.id, tone: patch }, live);
  const slider = (key: "contrast" | "light" | "grain" | "glow" | "chroma" | "vignette", label: string, min: number, max: number) => (
    <Slider key={key} label={label} name={`${effect.name} ${label.toLowerCase()}`} value={tone[key]} min={min} max={max} step={0.01} reset={base[key]} onLive={(v) => set({ [key]: v }, true)} onCommit={api.commit} />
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
function MaskSettings({ layer, api, painting, setPainting }: { layer: Layer; api: EditorApi; painting: Painting; setPainting: (p: Painting) => void }) {
  const { mask } = layer;
  const apple = useApple();
  const setMask = (patch: Partial<Layer["mask"]>, live?: boolean) => api.change({ kind: "mask", layer: layer.id, mask: patch }, live);
  const at = MASK_KINDS.findIndex((k) => k.id === mask.kind);
  const modeAt = PAINT_MODES.findIndex((m) => m.id === painting.mode);
  const D = DEFAULT_MASK;
  // a phone has no Alt or Escape to speak of
  const paintNote =
    painting.mode === "move"
      ? "Drag to move the picture."
      : api.phone
        ? `${painting.mode === "erase" ? "Erase" : "Paint"} on the picture.`
        : painting.mode === "erase"
          ? "Erase on the picture. Esc to move the picture."
          : `Paint on the picture. Hold ${apple ? "⌥" : "Alt"} to erase, Esc to move the picture.`;
  return (
    <Group title="Mask">
      <div className={styles.segmented} role="radiogroup" aria-label="Mask" data-count={MASK_KINDS.length} onKeyDown={chooseRadio}>
        {MASK_KINDS.map((kind, i) => (
          <button
            key={kind.id}
            type="button"
            role="radio"
            aria-checked={mask.kind === kind.id}
            tabIndex={i === at ? 0 : -1}
            onClick={() => {
              setMask({ kind: kind.id });
              // choosing Paint is choosing to paint
              if (kind.id === "paint" && painting.mode === "move") setPainting({ ...painting, mode: "paint" });
            }}
          >
            {kind.label}
          </button>
        ))}
      </div>
      {mask.kind === "fade" ? (
        <>
          <Slider label="Angle" value={mask.fade.angle} min={0} max={360} step={1} unit="°" reset={D.fade.angle} onLive={(v) => setMask({ fade: { ...mask.fade, angle: v } }, true)} onCommit={api.commit} />
          <Slider label="Position" value={mask.fade.at} min={0} max={1} step={0.01} reset={D.fade.at} onLive={(v) => setMask({ fade: { ...mask.fade, at: v } }, true)} onCommit={api.commit} />
          <Slider label="Softness" value={mask.fade.soft} min={0} max={1} step={0.01} reset={D.fade.soft} onLive={(v) => setMask({ fade: { ...mask.fade, soft: v } }, true)} onCommit={api.commit} />
        </>
      ) : null}
      {mask.kind === "spot" ? (
        <>
          <Slider label="Size" value={mask.spot.r} min={0.02} max={1} step={0.01} reset={D.spot.r} onLive={(v) => setMask({ spot: { ...mask.spot, r: v } }, true)} onCommit={api.commit} />
          <Slider label="Softness" value={mask.spot.soft} min={0} max={1} step={0.01} reset={D.spot.soft} onLive={(v) => setMask({ spot: { ...mask.spot, soft: v } }, true)} onCommit={api.commit} />
          <p className={styles.note}>Drag on the picture to place it, or use the arrow keys on it.</p>
        </>
      ) : null}
      {mask.kind === "paint" ? (
        <>
          <div className={styles.segmented} role="radiogroup" aria-label="On the picture" data-count={PAINT_MODES.length} onKeyDown={chooseRadio}>
            {PAINT_MODES.map((mode, i) => (
              <button key={mode.id} type="button" role="radio" aria-checked={painting.mode === mode.id} tabIndex={i === modeAt ? 0 : -1} onClick={() => setPainting({ ...painting, mode: mode.id })}>
                {mode.id === "paint" ? <Paintbrush size={13} aria-hidden="true" /> : null}
                {mode.label}
              </button>
            ))}
          </div>
          <Slider label="Brush" value={painting.brush} min={0.02} max={BRUSH_MAX} step={0.01} reset={PAINTING_START.brush} onLive={(v) => setPainting({ ...painting, brush: v })} onCommit={() => undefined} />
          <div className={styles.actionRow}>
            <button type="button" className={styles.textButton} onClick={() => setMask({ paint: (MASK_LEVELS - 1).toString(16).repeat(MASK_GRID * MASK_GRID) })}>Fill</button>
            <button type="button" className={styles.textButton} onClick={() => setMask({ paint: EMPTY_PAINT })}>Clear</button>
          </div>
          <p className={styles.note}>{paintNote}</p>
        </>
      ) : null}
      {mask.kind === "tone" ? (
        <>
          <Choice label="Tones" value={mask.tone.band} options={[{ value: "shadows", label: "Shadows" }, { value: "mids", label: "Mids" }, { value: "highlights", label: "Highlights" }]} onChange={(band) => setMask({ tone: { ...mask.tone, band: band as Layer["mask"]["tone"]["band"] } })} />
          <Slider label="Width" value={mask.tone.w} min={0.05} max={1} step={0.01} reset={D.tone.w} onLive={(v) => setMask({ tone: { ...mask.tone, w: v } }, true)} onCommit={api.commit} />
          <Slider label="Softness" value={mask.tone.soft} min={0} max={1} step={0.01} reset={D.tone.soft} onLive={(v) => setMask({ tone: { ...mask.tone, soft: v } }, true)} onCommit={api.commit} />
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
  painting: Painting;
  setPainting: (p: Painting) => void;
};

/** The Adjust tab: the layers, then the picked layer's effect, tone, blend and mask. */
export function AdjustPanel({ api, fresh, painting, setPainting }: Props) {
  const { design, layer: picked } = api;
  const list = useRef<HTMLOListElement>(null);
  const none = useRef<HTMLDivElement>(null);
  const [dragging, setDragging] = useState<{ id: string; over: number } | null>(null);
  const top = [...design.layers].reverse();
  const effect = picked ? effectById(picked.effect) : undefined;

  const remove = (layer: Layer) => {
    const at = design.layers.indexOf(layer);
    api.change({ kind: "remove", layer: layer.id });
    if (picked?.id === layer.id) {
      const rest = design.layers.filter((l) => l.id !== layer.id);
      api.pickLayer(rest.at(-1)?.id ?? null);
    }
    // Undo puts it back where it was, keeping what changed since
    api.say(`Removed ${layerName(layer)}`, () => api.putBackLayers([{ layer, at }], layer.id));
    // the focus goes on to the row below (the list is top first), or the one above, or the empty list's words
    const shown = top.indexOf(layer);
    const next = top[shown + 1] ?? top[shown - 1];
    focusSoon([() => next && list.current?.querySelector(`[data-layer="${next.id}"] button`), () => none.current]);
  };
  const onRowKey = (event: ReactKeyboardEvent<HTMLElement>, layer: Layer) => {
    if (!event.altKey || (event.key !== "ArrowUp" && event.key !== "ArrowDown")) return;
    event.preventDefault();
    api.change({ kind: "move", layer: layer.id, by: event.key === "ArrowUp" ? 1 : -1 });
    requestAnimationFrame(() => list.current?.querySelector<HTMLElement>(`[data-layer="${layer.id}"] button`)?.focus());
  };
  // Dragging a row by its grip: it lands in the gap the pointer is nearest, which a line marks. The gaps count from the
  // top: 0 above the first row, the number of rows below the last.
  const gapAt = (clientY: number) => [...(list.current?.querySelectorAll<HTMLElement>("li") ?? [])].filter((row) => row.getBoundingClientRect().top + row.offsetHeight / 2 < clientY).length;
  const startDrag = (event: ReactPointerEvent<HTMLElement>, layer: Layer) => {
    event.currentTarget.setPointerCapture(event.pointerId);
    setDragging({ id: layer.id, over: top.findIndex((l) => l.id === layer.id) });
  };
  const moveDrag = (event: ReactPointerEvent<HTMLElement>) => {
    if (!dragging) return;
    const over = gapAt(event.clientY);
    if (over !== dragging.over) setDragging({ ...dragging, over });
  };
  // the gaps on either side of the lifted row leave it where it is
  const lifted = dragging ? top.findIndex((l) => l.id === dragging.id) : -1;
  const dropGap = dragging && dragging.over !== lifted && dragging.over !== lifted + 1 ? dragging.over : null;
  const endDrag = () => {
    if (!dragging) return;
    // its place once lifted out: a gap below it is one place higher; the list shows the top first, the stack is bottom first
    const to = dropGap === null ? lifted : dropGap > lifted ? dropGap - 1 : dropGap;
    if (lifted >= 0 && to !== lifted) api.change({ kind: "move", layer: dragging.id, by: lifted - to });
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
                <li key={layer.id} data-layer={layer.id} data-picked={isPicked || undefined} data-fresh={fresh === layer.id || undefined} data-hidden={layer.hidden || undefined} data-drop={dropGap === i ? "before" : dropGap === top.length && i === top.length - 1 ? "after" : undefined} data-lifted={dragging?.id === layer.id || undefined}>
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
                    <Tile source={api.tilePicture} layers={[{ ...layer, hidden: false, mask: DEFAULT_MASK, blend: "source-over", opacity: 1 }]} className={fx.layerThumb} width={44} height={32} />
                    <span className={fx.layerText}>
                      <b>{effectName(layer)}</b>
                      {detail ? <span>{detail}</span> : null}
                    </span>
                  </button>
                  <button type="button" className={styles.iconButton} aria-pressed={layer.hidden} aria-label={layer.hidden ? `Show ${name}` : `Hide ${name}`} data-tip={layer.hidden ? "Show" : "Hide"} data-tip-side="bottom-end" onClick={() => api.change({ kind: "hide", layer: layer.id, hidden: !layer.hidden })}>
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
          <div ref={none} className={fx.noEffect} tabIndex={-1}>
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
            <Choice label="Blend" value={picked.blend} options={BLENDS.map((b) => ({ value: b.id, label: b.label }))} onChange={(blend) => api.change({ kind: "blend", layer: picked.id, blend: blend as Layer["blend"] })} />
            <Slider label="Opacity" value={Math.round(picked.opacity * 100)} min={0} max={100} step={1} unit="%" reset={100} onLive={(v) => api.change({ kind: "opacity", layer: picked.id, opacity: v / 100 }, true)} onCommit={api.commit} />
          </Group>
          <MaskSettings layer={picked} api={api} painting={painting} setPainting={setPainting} />
        </>
      ) : null}
    </>
  );
}
