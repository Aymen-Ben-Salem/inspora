"use client";

import { useState } from "react";
import { ArrowLeftRight, Hash, ImageUp, RotateCcw, Shuffle } from "lucide-react";
import { ARCHIVE_PALETTES } from "@/features/tools/backgrounds/color/archive-palettes";
import { hexList } from "@/features/tools/backgrounds/color/palette";
import { shuffleColours } from "@/features/tools/backgrounds/color/shuffle";
import { type Layer, isShown, setValue, usesPictureColours } from "@/features/tools/effects/design";
import { type ColourRole, type EffectEntry, effectById } from "@/features/tools/effects/table";
import { ColourPicker } from "../backgrounds/colour-picker";
import { Group, Option, OptionGroup, OWN_DISABLED_STATE, Switcher } from "../picker";
import styles from "../tools.module.css";
import { Choice, RoleSwatch, Slider, Toggle } from "./controls";
import type { EditorApi } from "./editor-api";
import fx from "./effects.module.css";

const luminance = (hex: string) => {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const contrast = (a: string, b: string) => (Math.max(luminance(a), luminance(b)) + 0.05) / (Math.min(luminance(a), luminance(b)) + 0.05);

/** The roles that show now (a role can depend on a setting) and take a colour. */
export const shownRoles = (effect: EffectEntry, layer: Layer) => effect.colours.roles.filter((r) => isShown(r.when, layer.values));

/**
 * Colours given to an effect's roles, readable: the darkest as ink, the lightest as paper, the rest between. Ink and
 * paper keep at least 3:1 between them, or the roles take the palette's two most distant colours.
 */
export function assignRoles(roles: readonly ColourRole[], colours: readonly string[]): Record<string, string> {
  const sorted = [...colours].sort((a, b) => luminance(a) - luminance(b));
  const out: Record<string, string> = {};
  const paper = roles.find((r) => r.key === "paper");
  const inks = roles.filter((r) => r.key !== "paper");
  if (paper) out.paper = sorted[sorted.length - 1];
  inks.forEach((role, i) => {
    if (role.optional && !colours.length) return;
    out[role.key] = sorted[Math.min(i, Math.max(0, sorted.length - (paper ? 2 : 1)))];
  });
  if (paper && out.ink && contrast(out.ink, out.paper) < 3) {
    out.ink = sorted[0];
    out.paper = sorted[sorted.length - 1];
  }
  return out;
}

const paletteFor = (effect: EffectEntry, layer: Layer) => shownRoles(effect, layer).map((r) => String(layer.values[r.key] ?? "")).filter(Boolean);

type Props = { api: EditorApi; onFromImage: () => Promise<string[] | null> };

/** The Colours panel: the picked layer's colour roles, Custom or Original, fixed palettes, palettes from works. */
export function ColoursPanel({ api, onFromImage }: Props) {
  const { layer, works } = api;
  const [open, setOpen] = useState<string | null>(null);
  const [hexOpen, setHexOpen] = useState(false);
  const [hexTyped, setHexTyped] = useState<string | null>(null);
  const [fromImage, setFromImage] = useState<string[] | null>(null);
  const effect = layer ? effectById(layer.effect) : undefined;
  if (!layer || !effect) return <p className={styles.note}>Add an effect to choose its colours.</p>;

  const roles = shownRoles(effect, layer);
  const original = usesPictureColours(effect, layer.values);
  const apply = (colours: readonly string[], palette: string | null, live = false) => {
    const values = assignRoles(roles, colours);
    api.set({ ...api.design, layers: api.design.layers.map((l) => (l.id === layer.id ? { ...l, values: { ...l.values, ...values, ...(effect.colours.original ? { colour: effect.colours.original.custom.value } : {}) } } : l)), origin: { ...api.design.origin, palette } }, live);
  };
  const tryPalette = (name: string, colours: readonly string[]) => {
    const values = assignRoles(roles, colours);
    api.tryOn(name, { ...api.design, layers: api.design.layers.map((l) => (l.id === layer.id ? { ...l, values: { ...l.values, ...values, ...(effect.colours.original ? { colour: effect.colours.original.custom.value } : {}) } } : l)) });
  };
  const palettes = ARCHIVE_PALETTES.filter((p) => works[p.post]);
  const current = paletteFor(effect, layer);

  if (effect.ownColours || !roles.length) {
    return (
      <>
        <Group title={effect.name}>
          <p className={styles.note}>{effect.name} keeps your picture’s own colours. Chroma, Light and Contrast in Adjust change how they come out.</p>
        </Group>
        {effect.colours.fixed ? (
          <Group title="Palette">
            <Choice label={effect.colours.fixed.label} value={String(layer.values[effect.colours.fixed.key])} options={effect.colours.fixed.options} onChange={(v) => api.setLayer((l) => setValue(l, effect.colours.fixed!.key, v))} />
          </Group>
        ) : null}
      </>
    );
  }

  return (
    <>
      {effect.colours.original ? (
        <Switcher
          id="colour-source"
          label="Colours"
          value={original ? "image" : "custom"}
          onChange={(v) => api.setLayer((l) => ({ ...l, values: { ...l.values, colour: v === "image" ? "image" : effect.colours.original!.custom.value } }))}
          options={[{ value: "custom", label: effect.colours.original.custom.label }, { value: "image", label: "Original" }]}
        />
      ) : null}
      {effect.colours.fixed && isShown(effect.colours.fixed.when, layer.values) ? (
        <Group title="Palette">
          <Choice label={effect.colours.fixed.label} value={String(layer.values[effect.colours.fixed.key])} options={effect.colours.fixed.options} onChange={(v) => api.setLayer((l) => setValue(l, effect.colours.fixed!.key, v))} />
        </Group>
      ) : null}
      <div className={fx.tabBody} id={`colour-source-${original ? "image" : "custom"}-panel`} role={effect.colours.original ? "tabpanel" : undefined} aria-labelledby={effect.colours.original ? `colour-source-${original ? "image" : "custom"}` : undefined}>
      <Group
        title={original ? "Your picture’s colours" : "Your colours"}
        action={
          <button type="button" className={styles.headAction} aria-label={`Reset ${effect.name}’s colours`} onClick={() => api.setLayer((l) => ({ ...l, values: { ...l.values, ...Object.fromEntries(effect.colours.roles.map((r) => [r.key, r.value])) } }))}>
            <RotateCcw size={13} aria-hidden="true" />Reset
          </button>
        }
      >
        {original ? <p className={styles.note}>The effect prints in the colours of your picture. {roles.some((r) => r.key === "paper") ? "Its paper stays yours to choose." : ""}</p> : null}
        <div className={fx.roles}>
          {roles.filter((r) => !original || r.key === "paper").map((role) => (
            <RoleSwatch key={role.key} label={role.label} colour={String(layer.values[role.key] ?? "")} open={open === role.key} onClick={() => setOpen(open === role.key ? null : role.key)} />
          ))}
        </div>
        {open && roles.some((r) => r.key === open) ? (
          <ColourPicker
            key={open}
            colour={String(layer.values[open] || "#808080")}
            onLive={(hex) => api.setLayer((l) => ({ ...l, values: { ...l.values, [open]: hex } }), true)}
            onCancel={() => { api.commit(); setOpen(null); }}
            onDone={() => { api.commit(); setOpen(null); }}
          >
            {roles.find((r) => r.key === open)?.optional ? (
              <button type="button" className={styles.textButton} onClick={() => { api.setLayer((l) => ({ ...l, values: { ...l.values, [open]: "" } })); setOpen(null); }}>None</button>
            ) : null}
          </ColourPicker>
        ) : null}
        {!original ? (
          <div className={styles.actionRow}>
            <button type="button" className={styles.textButton} onClick={() => apply(shuffleColours({ colours: current.length >= 2 ? current : ["#1e1e1d", "#f4f1ea"], locks: current.map(() => false) }).colours, null)}><Shuffle size={14} aria-hidden="true" />Shuffle <kbd>R</kbd></button>
            <button type="button" className={styles.textButton} onClick={() => apply([...current].reverse(), api.design.origin.palette)} {...OWN_DISABLED_STATE} disabled={current.length < 2}><ArrowLeftRight size={14} aria-hidden="true" />Reverse</button>
            <button
              type="button"
              className={styles.textButton}
              onClick={async () => {
                const colours = await onFromImage();
                if (colours) {
                  setFromImage(colours);
                  apply(colours, null);
                }
              }}
            >
              <ImageUp size={14} aria-hidden="true" />From your picture
            </button>
            <button type="button" className={styles.textButton} aria-expanded={hexOpen} aria-controls="hex-list" onClick={() => setHexOpen(!hexOpen)}><Hash size={14} aria-hidden="true" />Hex codes</button>
          </div>
        ) : null}
        {fromImage && !original ? (
          <div className={fx.fromImage}>
            <span className={styles.paletteStrip}>{fromImage.map((c, i) => <i key={i} style={{ background: c }} />)}</span>
            <span className={styles.note}>5 colours from your picture</span>
          </div>
        ) : null}
        {hexOpen && !original ? (
          <label className={styles.hexList}>
            <span className={styles.srOnly}>The colours as hex codes</span>
            <textarea
              id="hex-list"
              className={styles.hexField}
              rows={2}
              spellCheck={false}
              value={hexTyped ?? current.join(" ")}
              aria-invalid={(hexTyped !== null && !hexList(hexTyped)) || undefined}
              onFocus={() => setHexTyped(current.join(" "))}
              onChange={(event) => {
                setHexTyped(event.target.value);
                const colours = hexList(event.target.value);
                if (colours) apply(colours, api.design.origin.palette, true);
              }}
              onBlur={() => { setHexTyped(null); api.commit(); }}
            />
            <small>Darkest goes to the ink, lightest to the paper.</small>
          </label>
        ) : null}
      </Group>
      </div>
      {!original ? (
        <OptionGroup label="From works on Inspora" count={palettes.length} columns="palettes" hidden={!palettes.length} onPreviewEnd={api.leaveTrial}>
          {palettes.map((p, i) => {
            const work = works[p.post];
            return (
              <Option
                key={p.post}
                label={`${work.title}, colours by @${work.creator.username}`}
                selected={api.design.origin.palette === p.post}
                focusable={i === 0}
                onPreview={() => tryPalette(`${work.title}’s colours`, p.colours)}
                onSelect={() => { api.endTrial(); apply(p.colours, p.post); }}
              >
                <span className={styles.paletteStrip}>{p.colours.map((c, k) => <i key={k} style={{ background: c }} />)}</span>
                <span className={styles.tileName}>{work.title}</span>
                <span className={styles.tileMeta}>@{work.creator.username}</span>
              </Option>
            );
          })}
        </OptionGroup>
      ) : null}
    </>
  );
}

/** The Adjust panel: the picked layer's tone pass. */
export function AdjustPanel({ api }: { api: EditorApi }) {
  const { layer } = api;
  const effect = layer ? effectById(layer.effect) : undefined;
  if (!layer || !effect) return <p className={styles.note}>Add an effect to adjust it.</p>;
  const tone = layer.tone;
  const set = (patch: Partial<Layer["tone"]>, live?: boolean) => api.setLayer((l) => ({ ...l, tone: { ...l.tone, ...patch } }), live);
  const slider = (key: "contrast" | "light" | "grain" | "glow" | "chroma" | "vignette", label: string, min: number, max: number) => (
    <Slider key={key} label={label} name={`${effect.name} ${label.toLowerCase()}`} value={tone[key]} min={min} max={max} step={0.01} onLive={(v) => set({ [key]: v }, true)} onCommit={api.commit} />
  );
  return (
    <>
      <Group
        title={`Adjust · ${effect.name}`}
        action={
          <button type="button" className={styles.headAction} aria-label={`Reset ${effect.name}’s adjustments`} onClick={() => api.setLayer((l) => ({ ...l, tone: { ...effect.tone } }))}>
            <RotateCcw size={13} aria-hidden="true" />Reset
          </button>
        }
      >
        {slider("contrast", "Contrast", 0.5, 2)}
        {slider("light", "Light", -0.5, 0.5)}
        <hr className={styles.groupRule} />
        {slider("grain", "Grain", 0, 1)}
        {slider("glow", "Glow", 0, 1)}
        {slider("chroma", "Chroma", 0, 1)}
        {slider("vignette", "Vignette", 0, 1)}
        <hr className={styles.groupRule} />
        {effect.invert ? <Toggle label="Invert" note="Light becomes dark before the effect." checked={tone.invert} onChange={(invert) => set({ invert })} /> : <p className={styles.note}>{effect.name} has no Invert.</p>}
      </Group>
      <p className={styles.note}>Contrast, Light and Invert change the picture before the effect; Grain, Glow, Chroma and Vignette come after it. Each layer has its own.</p>
    </>
  );
}
