"use client";

import { useRef, useState } from "react";
import { ArrowLeftRight, Hash, ImageUp, Plus, RotateCcw, Shuffle, X } from "lucide-react";
import { hexList } from "@/features/tools/color/palette";
import { publicPalettes } from "@/features/tools/color/palette-pool";
import { builtOptions } from "@/features/tools/effects/built";
import { type ColourSource, addColour, canAddColour, fromHexList, layerColours, palColours, paletteIsMap, reversed, shuffled, swatchRoles, switchSource, withPalette } from "@/features/tools/effects/colours";
import { type Layer, isShown, usesPictureColours } from "@/features/tools/effects/design";
import { type Change, applyChange } from "@/features/tools/effects/editor-state";
import { type EffectEntry, effectById } from "@/features/tools/effects/table";
import { ColourPicker } from "../colour-picker";
import { useDismiss } from "../dismiss";
import { Group, Option, OptionGroup, OWN_DISABLED_STATE, Switcher } from "../picker";
import styles from "../tools.module.css";
import { Choice, RoleSwatch } from "./controls";
import type { EditorApi } from "./editor-api";
import { focusAtSoon } from "./focus";
import fx from "./effects.module.css";

// The Colours panel: the picked layer's colours. Custom or Original, each with a paper of its own; the fixed palettes an
// effect has (Dither's retro ones, Thermal's maps); for an effect that draws along a palette, the picture's colours or
// a palette of its own; the swatches with + after them, Shuffle, Reverse, five colours from your picture and the hex
// codes; then the palettes from works on Inspora, each credited to its work ("Colours from") while the layer keeps its
// colours. The hex codes and a colour picker close on Escape and on a press outside them.

/** A palette on a layer, given to its roles as colours.ts does, and where it came from (a work's post, or none). */
export function coloursChange(effect: EffectEntry, layer: Layer, colours: readonly string[], palette?: string | null): Change {
  return { kind: "colours", layer: layer.id, values: withPalette(effect, layer.values, colours), palette };
}

/** Shuffle on a layer: new colours that read, from no work. */
export const shuffleChange = (effect: EffectEntry, layer: Layer): Change => ({ kind: "colours", layer: layer.id, values: shuffled(effect, layer.values), palette: null });

/** Each layer's paper for Custom and for Original, kept while the page is open (a convenience, not part of the design). */
const keptPapers = new Map<string, Partial<Record<ColourSource, string>>>(); // by layer and effect
/** Each layer's own palette while it takes the picture's, so Fixed brings it back. */
const keptPalettes = new Map<string, string>();

type Props = { api: EditorApi; onFromImage: () => Promise<string[] | null> };

export function ColoursPanel({ api, onFromImage }: Props) {
  const { layer, works } = api;
  const [open, setOpen] = useState<string | null>(null);
  const [hexOpen, setHexOpen] = useState(false);
  const [hexTyped, setHexTyped] = useState<string | null>(null);
  const [fromImage, setFromImage] = useState<string[] | null>(null);
  const hexBox = useRef<HTMLLabelElement>(null);
  const resetButton = useRef<HTMLButtonElement>(null);
  const hexButton = useRef<HTMLButtonElement>(null);
  const swatches = useRef<HTMLDivElement>(null);
  // Escape or a press outside closes the hex codes; what was typed has landed already, as when the field is left.
  useDismiss(hexOpen, [hexBox, hexButton], (how) => {
    const focused = hexBox.current?.contains(document.activeElement);
    setHexOpen(false);
    setHexTyped(null);
    api.commit();
    if (how === "escape" && focused) hexButton.current?.focus();
  });
  const effect = layer ? effectById(layer.effect) : undefined;
  if (!layer || !effect) return <p className={styles.note}>Add an effect to choose its colours.</p>;

  const values = layer.values;
  const original = usesPictureColours(effect, values);
  const roles = swatchRoles(effect, values);
  const fixed = effect.colours.fixed;
  const ownPalette = effect.colours.palette && !original;
  const pal = palColours(values);
  const current = layerColours(effect, values); // in the hex list's order: the swatches, then the palette's
  const set = (next: Record<string, string>, live?: boolean) => api.change({ kind: "colours", layer: layer.id, values: next }, live);
  const palettes = publicPalettes(works);
  const fixedOptions = fixed ? builtOptions(fixed) : [];
  const fixedChange = (key: string, value: string): Change => ({ kind: "value", layer: layer.id, key, value });
  const fixedChoice = fixed && isShown(fixed.when, values) ? (
    <Group title="Palette">
      <Choice
        label={fixed.label}
        value={String(values[fixed.key])}
        options={fixedOptions}
        onChange={(v) => api.change(fixedChange(fixed.key, v))}
        // a palette the mouse rests on is tried on the stage
        onPreview={(v) => api.tryOn(fixedOptions.find((o) => o.value === v)?.label ?? v, applyChange(api.design, fixedChange(fixed.key, v)))}
        onPreviewEnd={api.leaveTrial}
      />
    </Group>
  ) : null;

  if (effect.ownColours || (!effect.colours.roles.length && !effect.colours.palette && !fixed)) {
    return <p className={styles.note}>{effect.name} uses your picture’s colours.</p>;
  }

  const switchTo = (to: ColourSource) => {
    const { values: next, kept } = switchSource(effect, values, to, keptPapers.get(`${layer.id}:${layer.effect}`) ?? {});
    keptPapers.set(`${layer.id}:${layer.effect}`, kept);
    set(next);
  };
  const palSource = async (to: "picture" | "fixed") => {
    if (to === "picture") {
      if (pal.length) keptPalettes.set(`${layer.id}:${layer.effect}`, pal.join(","));
      return set({ pal: "" });
    }
    const kept = keptPalettes.get(`${layer.id}:${layer.effect}`);
    if (kept) return set({ pal: kept });
    const colours = await onFromImage(); // none kept yet: your picture's colours, laid out as a palette is
    if (colours) api.change(coloursChange(effect, layer, colours, null));
  };
  const setPal = (list: readonly string[], live?: boolean) => set({ pal: list.join(",") }, live);
  // + after the swatches: an optional colour that is off, or one more in the palette, opened in the picker. A palette
  // from the picture becomes a fixed one first: the colours kept from before, or the picture's.
  const add = async () => {
    let picture: readonly string[] = [];
    if (effect.colours.palette && !pal.length && !paletteIsMap(effect)) picture = keptPalettes.get(`${layer.id}:${layer.effect}`)?.split(",") ?? (await onFromImage()) ?? [];
    const added = addColour(effect, values, picture);
    if (!added) return;
    set(added.values);
    setOpen(added.open);
  };
  const fromPicture = async () => {
    const colours = await onFromImage();
    if (!colours) return;
    setFromImage(colours);
    api.change(coloursChange(effect, layer, colours, null));
  };
  const reset = () => {
    const back: Record<string, string> = Object.fromEntries(effect.colours.roles.map((r) => [r.key, r.value]));
    if (effect.colours.original) back.colour = effect.colour === "original" ? "image" : effect.colours.original.custom.value;
    if (effect.colours.palette) back.pal = "";
    if (fixed && fixed.type === "choice") back[fixed.key] = String(fixed.value);
    api.change({ kind: "colours", layer: layer.id, values: back, palette: null });
  };
  // the swatch whose picker is open: a role's key, or "pal:<n>" for a colour of the palette
  const openColour = open?.startsWith("pal:") ? pal[Number(open.slice(4))] : open ? String(values[open] ?? "") : "";
  const openRole = open && !open.startsWith("pal:") ? roles.find((r) => r.key === open) : undefined;
  const setOpenColour = (hex: string, live?: boolean) => {
    if (!open) return;
    if (open.startsWith("pal:")) {
      const list = [...pal];
      list[Number(open.slice(4))] = hex;
      setPal(list, live);
    } else set({ [open]: hex }, live);
  };
  // A swatch taken out moves the focus to the one now in its place (the next), or the one before, or Add, or Reset.
  const swatchButtons = () => [...(swatches.current?.querySelectorAll<HTMLElement>("[data-swatch]") ?? [])];
  const removeSwatch = (swatch: Element | null | undefined, take: () => void) => {
    const at = swatchButtons().findIndex((button) => button === swatch);
    setOpen(null);
    take();
    focusAtSoon(swatchButtons, at, [() => swatches.current?.querySelector("[data-add-colour]"), () => resetButton.current]);
  };
  const pickerShown = open !== null && (openRole !== undefined || (open.startsWith("pal:") && Number(open.slice(4)) < pal.length));

  return (
    <>
      {effect.colours.original ? (
        <Switcher
          id="colour-source"
          label="Colours"
          value={original ? "image" : "custom"}
          onChange={(v) => switchTo(v === "image" ? "image" : "custom")}
          options={[{ value: "custom", label: effect.colours.original.custom.label }, { value: "image", label: "Original" }]}
        />
      ) : null}
      {fixedChoice}
      <div className={fx.tabBody} id={`colour-source-${original ? "image" : "custom"}-panel`} role={effect.colours.original ? "tabpanel" : undefined} aria-labelledby={effect.colours.original ? `colour-source-${original ? "image" : "custom"}` : undefined}>
        {ownPalette ? (
          <Switcher
            id="palette-source"
            label="Palette"
            value={pal.length ? "fixed" : "picture"}
            onChange={(v) => void palSource(v)}
            options={[{ value: "picture", label: paletteIsMap(effect) ? "Ink to paper" : "From the picture" }, { value: "fixed", label: "Fixed" }]}
          />
        ) : null}
        <Group
          title={original ? "Your picture’s colours" : "Your colours"}
          action={
            <button ref={resetButton} type="button" className={styles.headAction} aria-label={`Reset ${effect.name}’s colours`} onClick={reset}>
              <RotateCcw size={13} aria-hidden="true" />Reset
            </button>
          }
        >
          {roles.length || (ownPalette && pal.length) || canAddColour(effect, values) ? (
            <div ref={swatches} className={fx.roles}>
              {roles.map((role) =>
                role.optional ? (
                  // an optional colour shows while it is on; + turns it on, × off
                  values[role.key] ? (
                    <span key={role.key} className={fx.palSwatch}>
                      <RoleSwatch label={role.label} colour={String(values[role.key])} open={open === role.key} onClick={() => setOpen(open === role.key ? null : role.key)} />
                      <button type="button" className={fx.swatchRemove} aria-label={`Remove ${role.label.toLowerCase()}`} onClick={(event) => removeSwatch(event.currentTarget.parentElement?.querySelector("[data-swatch]"), () => set({ [role.key]: "" }))}>
                        <X size={10} aria-hidden="true" />
                      </button>
                    </span>
                  ) : null
                ) : (
                  <RoleSwatch key={role.key} label={role.label} colour={String(values[role.key] ?? "")} open={open === role.key} onClick={() => setOpen(open === role.key ? null : role.key)} />
                ),
              )}
              {ownPalette
                ? pal.map((hex, i) => (
                    <span key={`pal-${i}`} className={fx.palSwatch}>
                      <RoleSwatch label={String(i + 1)} colour={hex} open={open === `pal:${i}`} onClick={() => setOpen(open === `pal:${i}` ? null : `pal:${i}`)} />
                      {pal.length > (paletteIsMap(effect) ? 1 : 2) ? (
                        <button type="button" className={fx.swatchRemove} aria-label={`Remove colour ${i + 1}`} onClick={(event) => removeSwatch(event.currentTarget.parentElement?.querySelector("[data-swatch]"), () => setPal(pal.filter((_, k) => k !== i)))}>
                          <X size={10} aria-hidden="true" />
                        </button>
                      ) : null}
                    </span>
                  ))
                : null}
              {canAddColour(effect, values) ? (
                <button type="button" className={fx.role} aria-label="Add a colour" data-add-colour onClick={() => void add()}>
                  <i className={`${styles.swatch} ${styles.addSwatch}`}><Plus size={16} aria-hidden="true" /></i>
                  <span>Add</span>
                </button>
              ) : null}
            </div>
          ) : (
            <p className={styles.note}>{ownPalette ? (paletteIsMap(effect) ? "Ink to paper, with no palette between." : "The palette comes from your picture.") : "These settings draw in fixed colours."}</p>
          )}
          {pickerShown ? (
            <ColourPicker
              key={open}
              colour={openColour || "#808080"}
              onLive={(hex) => setOpenColour(hex, true)}
              onCancel={() => { api.cancel(); setOpen(null); }}
              onDone={() => { api.commit(); setOpen(null); }}
            >
              {openRole?.optional ? (
                <button type="button" className={styles.textButton} onClick={() => removeSwatch(swatches.current?.querySelector('[data-swatch][aria-expanded="true"]'), () => set({ [openRole.key]: "" }))}>Remove</button>
              ) : null}
            </ColourPicker>
          ) : null}
          {/* on Original, Shuffle and From your picture bring the layer's own colours (Custom), as R does */}
          <div className={styles.actionRow}>
            <button type="button" className={styles.textButton} onClick={() => api.change(shuffleChange(effect, layer))}><Shuffle size={14} aria-hidden="true" />Shuffle <kbd>R</kbd></button>
            {!original ? <button type="button" className={styles.textButton} onClick={() => api.change({ kind: "colours", layer: layer.id, values: reversed(effect, values) })} {...OWN_DISABLED_STATE} disabled={current.length < 2}><ArrowLeftRight size={14} aria-hidden="true" />Reverse</button> : null}
            <button type="button" className={styles.textButton} onClick={() => void fromPicture()}><ImageUp size={14} aria-hidden="true" />From your picture</button>
            {!original ? <button ref={hexButton} type="button" className={styles.textButton} aria-expanded={hexOpen} aria-controls="hex-list" onClick={() => setHexOpen(!hexOpen)} {...OWN_DISABLED_STATE} disabled={!current.length}><Hash size={14} aria-hidden="true" />Hex codes</button> : null}
          </div>
          {fromImage && !original ? (
            <div className={fx.fromImage}>
              <span className={styles.paletteStrip}>{fromImage.map((c, i) => <i key={i} style={{ background: c }} />)}</span>
              <span className={styles.note}>{fromImage.length} colours from your picture</span>
            </div>
          ) : null}
          {hexOpen && !original && current.length ? (
            <label ref={hexBox} className={styles.hexList}>
              <span className={styles.srOnly}>The colours as hex codes</span>
              <textarea
                id="hex-list"
                className={styles.hexField}
                rows={2}
                spellCheck={false}
                value={hexTyped ?? current.join(" ")}
                aria-invalid={(hexTyped !== null && !fromHexListOf(effect, layer, hexTyped)) || undefined}
                onFocus={() => setHexTyped(current.join(" "))}
                onChange={(event) => {
                  setHexTyped(event.target.value);
                  const next = fromHexListOf(effect, layer, event.target.value);
                  if (next) set(next, true);
                }}
                onBlur={() => { setHexTyped(null); api.commit(); }}
              />
              <small>{roles.length > 1 ? `In order: ${roles.map((r) => r.label.toLowerCase()).join(", ")}${pal.length ? ", then the palette" : ""}.` : pal.length ? "In order, then the palette." : "One code a colour."}</small>
            </label>
          ) : null}
        </Group>
      </div>
      <OptionGroup label="From works on Inspora" count={palettes.length} columns="palettes" hidden={!palettes.length} onPreviewEnd={api.leaveTrial}>
        {palettes.map((p, i) => {
          const work = works[p.post];
          return (
            <Option
              key={p.post}
              label={`${work.title}, colours by @${work.creator.username}`}
              selected={layer.palette === p.post}
              focusable={i === 0}
              onPreview={() => api.tryOn(`${work.title}’s colours`, applyChange(api.design, coloursChange(effect, layer, p.colours, p.post)))}
              onSelect={() => { api.endTrial(); api.change(coloursChange(effect, layer, p.colours, p.post)); }}
            >
              <span className={styles.paletteStrip}>{p.colours.map((c, k) => <i key={k} style={{ background: c }} />)}</span>
              <span className={styles.tileName}>{work.title}</span>
              <span className={styles.tileMeta}>@{work.creator.username}</span>
            </Option>
          );
        })}
      </OptionGroup>
    </>
  );
}

/** The colours typed in the hex list, given to the layer in the list's order; null when they don't fit it. */
function fromHexListOf(effect: EffectEntry, layer: Layer, text: string) {
  const codes = hexList(text);
  return codes ? fromHexList(effect, layer.values, codes) : null;
}
