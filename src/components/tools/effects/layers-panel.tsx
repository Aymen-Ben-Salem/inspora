"use client";

import { type KeyboardEvent as ReactKeyboardEvent, type PointerEvent as ReactPointerEvent, type ReactNode, useRef, useState } from "react";
import { Eye, EyeOff, GripVertical, Layers, Paintbrush, Plus, RotateCcw, Trash2 } from "lucide-react";
import { BLENDS, type Layer, MASK_GRID, MASK_KINDS, MASK_LEVELS, MAX_LAYERS, EMPTY_PAINT, isShown, moveLayer, removeLayer, resetLayer, setValue } from "@/features/tools/effects/design";
import { EFFECT_CATEGORIES, type EffectCategory, type EffectSetting, effectById } from "@/features/tools/effects/table";
import { Group, OWN_DISABLED_STATE, chooseRadio } from "../picker";
import styles from "../tools.module.css";
import { Choice, Fold, Slider, Toggle } from "./controls";
import type { EditorApi } from "./editor-api";
import { Tile } from "./pictures";
import fx from "./effects.module.css";

const CATEGORY_LABEL = Object.fromEntries(EFFECT_CATEGORIES.map((c) => [c.id, c.label])) as Record<EffectCategory, string>;
/** Our own tips, by category. */
const TIPS: Record<EffectCategory, string> = {
  print: "Lower Detail for bigger dots and lines. Original prints in your picture’s own colours.",
  pixel: "Fewer cells read as a bolder pattern; a gap turns the cells into separate dots or lights.",
  glitch: "Glitches look best in small doses: a Fade or Spot mask keeps the subject clean.",
  drawn: "Contrast in Adjust decides how much of the picture turns into line.",
  glass: "Move the picture in the frame to change what the glass catches.",
  light: "These work on the brightest parts: raise Light in Adjust to give them more.",
  material: "Bigger pieces read as a texture from afar; smaller ones keep more of the picture.",
};
/** Past this many settings, the rest fold under Advanced. */
const SHOWN_SETTINGS = 5;

export const blendName = (blend: Layer["blend"]) => BLENDS.find((b) => b.id === blend)?.label ?? "Normal";
export function layerSummary(layer: Layer) {
  const mask = layer.mask.kind === "none" ? "" : ` · ${MASK_KINDS.find((m) => m.id === layer.mask.kind)?.label} mask`;
  return `${blendName(layer.blend)} · ${Math.round(layer.opacity * 100)}%${mask}`;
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

/** The picked layer's effect settings: its kind first, five settings, then Advanced. */
function EffectSettings({ layer, api, onChange }: { layer: Layer; api: EditorApi; onChange: () => void }) {
  const effect = effectById(layer.effect);
  if (!effect) return null;
  const shown = effect.settings.filter((s) => isShown(s.when, layer.values));
  const kind = shown.find((s) => s.key === effect.kind);
  const rest = shown.filter((s) => s !== kind);
  const first = rest.slice(0, SHOWN_SETTINGS);
  const more = rest.slice(SHOWN_SETTINGS);
  return (
    <Group
      title={effect.name}
      action={
        <span className={fx.headActions}>
          <button type="button" className={styles.headAction} onClick={onChange}>Change</button>
          <button type="button" className={styles.headAction} aria-label={`Reset ${effect.name} to its defaults`} onClick={() => api.setLayer(resetLayer)}>
            <RotateCcw size={13} aria-hidden="true" />Reset
          </button>
        </span>
      }
    >
      <p className={fx.about}>{effect.description}</p>
      {kind ? <SettingControl setting={kind} layer={layer} api={api} effectName={effect.name} /> : null}
      {first.map((s) => <SettingControl key={s.key} setting={s} layer={layer} api={api} effectName={effect.name} />)}
      {more.length ? (
        <Fold label="Advanced" count={more.length}>
          {more.map((s) => <SettingControl key={s.key} setting={s} layer={layer} api={api} effectName={effect.name} />)}
        </Fold>
      ) : null}
      <p className={fx.tip}><b>Tip</b> {TIPS[effect.category]}</p>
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
          <p className={styles.note}>Drag on the picture to place the spot.</p>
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
          <p className={styles.note}>Paint on the picture with the mouse or a finger: the layer shows where you paint.</p>
        </>
      ) : null}
      {mask.kind === "tone" ? (
        <>
          <Choice label="Tones" value={mask.tone.band} options={[{ value: "shadows", label: "Shadows" }, { value: "mids", label: "Mids" }, { value: "highlights", label: "Highlights" }]} onChange={(band) => setMask({ tone: { ...mask.tone, band: band as Layer["mask"]["tone"]["band"] } })} />
          <Slider label="Width" value={mask.tone.w} min={0.05} max={1} step={0.01} onLive={(v) => setMask({ tone: { ...mask.tone, w: v } }, true)} onCommit={api.commit} />
          <Slider label="Softness" value={mask.tone.soft} min={0} max={1} step={0.01} onLive={(v) => setMask({ tone: { ...mask.tone, soft: v } }, true)} onCommit={api.commit} />
        </>
      ) : null}
      {mask.kind !== "none" || mask.invert ? <hr className={styles.groupRule} /> : null}
      <Toggle label="Invert" note={mask.kind === "none" ? "Hides the layer everywhere." : "Shows the layer where the mask doesn’t."} checked={mask.invert} onChange={(invert) => setMask({ invert })} />
    </Group>
  );
}

type Props = {
  api: EditorApi;
  onAdd: () => void;
  onChange: (layer: Layer) => void;
  painting: { brush: number; erase: boolean };
  setPainting: (p: { brush: number; erase: boolean }) => void;
  /** The in-panel browser, when that variant is on and open. */
  browser?: ReactNode;
};

/** The Effects panel: the stack of up to four layers (top first), then the picked layer's settings, blend and mask. */
export function LayersPanel({ api, onAdd, onChange, painting, setPainting, browser }: Props) {
  const { design, layer: picked } = api;
  const list = useRef<HTMLOListElement>(null);
  const [dragging, setDragging] = useState<{ id: string; over: number } | null>(null);
  if (browser) return <>{browser}</>;
  const top = [...design.layers].reverse();

  const remove = (layer: Layer) => {
    const before = design;
    const effect = effectById(layer.effect);
    api.set(removeLayer(design, layer.id));
    if (picked?.id === layer.id) {
      const rest = design.layers.filter((l) => l.id !== layer.id);
      api.pickLayer(rest.at(-1)?.id ?? null);
    }
    api.say(`Removed ${effect?.name ?? "the layer"}`, () => {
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
      <Group
        title={`Your layers${design.layers.length ? ` · ${design.layers.length} of ${MAX_LAYERS}` : ""}`}
        action={
          design.layers.length ? (
            <button type="button" className={styles.headAction} {...OWN_DISABLED_STATE} disabled={design.layers.length >= MAX_LAYERS} onClick={onAdd}>
              <Plus size={14} aria-hidden="true" />Add
            </button>
          ) : undefined
        }
      >
        {design.layers.length ? (
          <ol ref={list} className={fx.layerList} aria-label="Layers, top first. Alt and the arrow keys move the focused one.">
            {top.map((layer, i) => {
              const effect = effectById(layer.effect);
              const isPicked = picked?.id === layer.id;
              return (
                <li key={layer.id} data-layer={layer.id} data-picked={isPicked || undefined} data-hidden={layer.hidden || undefined} data-drop={dragging && dragging.id !== layer.id && dragging.over === i ? "true" : undefined} data-lifted={dragging?.id === layer.id || undefined}>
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
                      <b>{effect?.name ?? layer.effect}</b>
                      <span>{layerSummary(layer)}</span>
                    </span>
                  </button>
                  <button type="button" className={styles.iconButton} aria-pressed={layer.hidden} aria-label={layer.hidden ? `Show ${effect?.name}` : `Hide ${effect?.name}`} data-tip={layer.hidden ? "Show" : "Hide"} data-tip-side="bottom-end" onClick={() => api.set({ ...design, layers: design.layers.map((l) => (l.id === layer.id ? { ...l, hidden: !l.hidden } : l)) })}>
                    {layer.hidden ? <EyeOff size={15} aria-hidden="true" /> : <Eye size={15} aria-hidden="true" />}
                  </button>
                  <button type="button" className={styles.iconButton} aria-label={`Delete ${effect?.name}`} data-tip="Delete" data-tip-side="bottom-end" onClick={() => remove(layer)}>
                    <Trash2 size={15} aria-hidden="true" />
                  </button>
                </li>
              );
            })}
          </ol>
        ) : (
          <div className={fx.noEffect}>
            <span className={fx.noEffectIcon} aria-hidden="true"><Layers size={18} strokeWidth={1.75} /></span>
            <p><b>No effect</b>Your picture as it is. Add an effect, or pick a preset, to start.</p>
            <button type="button" className={styles.primary} onClick={onAdd}><Plus size={15} aria-hidden="true" />Add effect</button>
          </div>
        )}
        {design.layers.length && design.layers.length < MAX_LAYERS ? (
          <button type="button" className={fx.addLayer} onClick={onAdd}><Plus size={14} aria-hidden="true" />Add effect</button>
        ) : null}
        {design.layers.length >= MAX_LAYERS ? <p className={styles.note}>Four layers is the most a design holds: delete one to add another.</p> : null}
      </Group>
      {picked ? (
        <>
          <EffectSettings layer={picked} api={api} onChange={() => onChange(picked)} />
          <Group title="Layer">
            <Choice label="Blend" value={picked.blend} options={BLENDS.map((b) => ({ value: b.id, label: b.label }))} onChange={(blend) => api.setLayer((l) => ({ ...l, blend: blend as Layer["blend"] }))} />
            <Slider label="Opacity" value={Math.round(picked.opacity * 100)} min={0} max={100} step={1} unit="%" onLive={(v) => api.setLayer((l) => ({ ...l, opacity: v / 100 }), true)} onCommit={api.commit} />
          </Group>
          <MaskSettings layer={picked} api={api} painting={painting} setPainting={setPainting} />
          <p className={styles.note}>{CATEGORY_LABEL[effectById(picked.effect)?.category ?? "print"]} · Settings, colours and Adjust follow the picked layer.</p>
        </>
      ) : null}
    </>
  );
}
