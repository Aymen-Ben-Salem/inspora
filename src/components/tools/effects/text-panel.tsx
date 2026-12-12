"use client";

import { type RefObject, useCallback, useRef, useState } from "react";
import { AlignCenter, AlignLeft, AlignRight, ChevronDown, Plus, Trash2 } from "lucide-react";
import { MAX_TEXT_LENGTH, MAX_TEXTS, TEXT_PLACEMENTS, type TextBlock } from "@/features/tools/effects/design";
import type { TextBox } from "@/features/tools/effects/engine";
import { FONT_GROUPS, FONTS, fontById, type TextFont, weightsOf } from "@/features/tools/effects/text/fonts";
import { estimateBox, placeAt, POSITIONS, turnedShare } from "@/features/tools/effects/text/layout";
import { ColourPicker } from "../colour-picker";
import { useApple } from "../keys";
import { chooseRadio, Group, Option, OptionGroup, OWN_DISABLED_STATE, Picker, Switcher } from "../picker";
import styles from "../tools.module.css";
import { RoleSwatch, Slider } from "./controls";
import type { EditorApi } from "./editor-api";
import { nameFamily, useFontName } from "./fonts";
import fx from "./effects.module.css";

type Props = {
  api: EditorApi;
  selected: string | null;
  onSelect: (id: string | null) => void;
  textArea: RefObject<HTMLTextAreaElement | null>;
  /** The editor's own, as T and Delete use them. */
  onAdd: () => void;
  onDelete: (id: string) => void;
  /** How the engine laid the blocks out on the stage, and the frame's width over its height: positions place by them. */
  boxes: readonly TextBox[];
  aspect: number;
  /** The media storage's address, where the fonts' names are. */
  media: string;
};

/** A family's name set in itself, its subset loaded once it is in view. */
function FontName({ font, media, className, weight }: { font: TextFont; media: string; className?: string; weight?: number }) {
  const ref = useFontName<HTMLSpanElement>(font, media);
  return <span ref={ref} className={className} style={{ fontFamily: nameFamily(font), fontWeight: weight }}>{font.family}</span>;
}

/** The Text panel: up to four blocks; the picked one's words, placement, font and type settings. */
export function TextPanel({ api, selected, onSelect, textArea, onAdd, onDelete, boxes, aspect, media }: Props) {
  const { design } = api;
  const block = design.texts.find((t) => t.id === selected) ?? null;
  const [fontOpen, setFontOpen] = useState(false);
  const [colourOpen, setColourOpen] = useState(false);
  const fontButton = useRef<HTMLButtonElement>(null);
  const closeFont = useCallback(() => setFontOpen(false), [setFontOpen]);
  const set = (patch: Partial<TextBlock>, live?: boolean) => block && api.change({ kind: "text", text: block.id, patch }, live);

  const font = block ? fontById(block.font) : undefined;
  const weights = font ? weightsOf(font) : [];
  // where each position puts the block: its turned box against the margin, as the engine laid it out
  const half = block ? turnedShare(boxes.find((b) => b.id === block.id) ?? estimateBox(block), block.rotate, aspect) : null;
  const showsEffect = design.layers.some((l) => !l.hidden && l.opacity > 0);
  const apple = useApple();

  return (
    <>
      <Group
        title={`Your text${design.texts.length ? ` · ${design.texts.length} of ${MAX_TEXTS}` : ""}`}
        action={
          <button type="button" className={styles.headAction} {...OWN_DISABLED_STATE} disabled={design.texts.length >= MAX_TEXTS} onClick={onAdd} aria-keyshortcuts="T">
            <Plus size={14} aria-hidden="true" />Add text
          </button>
        }
      >
        {design.texts.length ? (
          <div className={fx.textChips} role="listbox" aria-label="Text blocks">
            {design.texts.map((t) => (
              <button key={t.id} type="button" role="option" aria-selected={t.id === selected} className={fx.textChip} onClick={() => onSelect(t.id)}>
                <span>{t.text.split("\n")[0].trim() || "Empty"}</span>
                <small>{fontById(t.font)?.family} · {TEXT_PLACEMENTS.find((p) => p.id === t.placement)?.label}</small>
              </button>
            ))}
          </div>
        ) : (
          <p className={styles.note}>No text yet. Add a block to write on your picture: up to four, of 200 characters each. <kbd className={fx.kbd}>T</kbd> adds one.</p>
        )}
      </Group>
      {block ? (
        <>
          <Group
            title="Words"
            action={
              <button type="button" className={styles.headAction} aria-label="Delete this text block" onClick={() => onDelete(block.id)}>
                <Trash2 size={13} aria-hidden="true" />Delete
              </button>
            }
          >
            <label className={fx.textField}>
              <span className={styles.srOnly}>The block’s words</span>
              <textarea
                ref={textArea}
                className={styles.hexField}
                rows={3}
                value={block.text}
                maxLength={MAX_TEXT_LENGTH}
                onChange={(e) => set({ text: e.target.value }, true)}
                onBlur={api.commit}
              />
              <small aria-live="polite">{[...block.text].length} / {MAX_TEXT_LENGTH}</small>
            </label>
            <Switcher id="text-placement" label="Placement" value={block.placement} onChange={(placement) => set({ placement })} options={TEXT_PLACEMENTS.map((p) => ({ value: p.id, label: p.label }))} />
            <p id={`text-placement-${block.placement}-panel`} role="tabpanel" aria-labelledby={`text-placement-${block.placement}`} className={styles.note}>
              {TEXT_PLACEMENTS.find((p) => p.id === block.placement)?.about}
              {block.placement !== "over" && !showsEffect ? " Add an effect to see it." : null}
            </p>
          </Group>
          <Group title="Type">
            <div className={fx.fontRow}>
              <button ref={fontButton} type="button" className={fx.fontButton} aria-haspopup="dialog" aria-expanded={fontOpen} aria-label={`Font: ${font?.family}. Choose another`} onClick={() => setFontOpen(!fontOpen)}>
                {font ? <FontName font={font} media={media} /> : null}
                <small>{FONT_GROUPS.find((g) => g.id === font?.group)?.label}</small>
                <ChevronDown size={14} aria-hidden="true" />
              </button>
              <Picker open={fontOpen} onClose={closeFont} title="Fonts" description="82 open-licence fonts, loaded only when a block uses one." className={styles.popShapes} returnFocus={fontButton} bare>
                {FONT_GROUPS.map((group) => {
                  const fonts = FONTS.filter((f) => f.group === group.id);
                  return (
                    <OptionGroup key={group.id} label={group.label} count={fonts.length} columns="list">
                      {fonts.map((f, i) => (
                        <Option key={f.id} label={f.family} selected={f.id === block.font} focusable={fonts.some((x) => x.id === block.font) ? f.id === block.font : i === 0} onSelect={() => { set({ font: f.id, weight: Math.min(f.weights[1], Math.max(f.weights[0], block.weight)) }); setFontOpen(false); fontButton.current?.focus(); }}>
                          <FontName font={f} media={media} className={styles.listName} />
                          <span className={styles.listMeta}>{f.cut === "variable" ? `${f.weights[0]}–${f.weights[1]}` : f.cut.join(" · ")}</span>
                        </Option>
                      ))}
                    </OptionGroup>
                  );
                })}
              </Picker>
            </div>
            {weights.length > 1 ? (
              <Slider label="Weight" value={block.weight} min={weights[0]} max={weights[weights.length - 1]} step={weights[1] - weights[0]} onLive={(v) => set({ weight: v }, true)} onCommit={api.commit} />
            ) : null}
            <Slider label="Size" value={Math.round(block.size * 1000) / 10} min={2} max={60} step={0.5} unit="%" onLive={(v) => set({ size: v / 100 }, true)} onCommit={api.commit} />
            <Slider label="Spacing" name="Letter spacing" value={block.spacing} min={-0.1} max={0.5} step={0.01} onLive={(v) => set({ spacing: v }, true)} onCommit={api.commit} />
            <Slider label="Line height" value={block.line} min={0.7} max={2} step={0.01} onLive={(v) => set({ line: v }, true)} onCommit={api.commit} />
            <div className={styles.field}>
              <span className={styles.fieldLabel} aria-hidden="true">Alignment</span>
              <div className={styles.segmented} role="radiogroup" aria-label="Alignment" data-count={3} onKeyDown={chooseRadio}>
                {([["left", "Left", AlignLeft], ["center", "Centre", AlignCenter], ["right", "Right", AlignRight]] as const).map(([value, label, Icon]) => (
                  <button key={value} type="button" role="radio" aria-checked={block.align === value} aria-label={label} tabIndex={block.align === value ? 0 : -1} onClick={() => set({ align: value })}>
                    <Icon size={14} aria-hidden="true" />
                  </button>
                ))}
              </div>
            </div>
          </Group>
          <Group title="Colour and place">
            <div className={fx.roles}>
              <RoleSwatch label="Colour" colour={block.colour} open={colourOpen} onClick={() => setColourOpen(!colourOpen)} />
            </div>
            {colourOpen ? (
              <ColourPicker colour={block.colour} onLive={(hex) => set({ colour: hex }, true)} onCancel={() => { api.commit(); setColourOpen(false); }} onDone={() => { api.commit(); setColourOpen(false); }} />
            ) : null}
            <Slider label="Opacity" value={Math.round(block.opacity * 100)} min={0} max={100} step={1} unit="%" onLive={(v) => set({ opacity: v / 100 }, true)} onCommit={api.commit} />
            <Slider label="Rotation" value={Math.round(block.rotate)} min={-180} max={180} step={1} unit="°" onLive={(v) => set({ rotate: v }, true)} onCommit={api.commit} />
            <div className={styles.field}>
              <span className={styles.fieldLabel}>Position</span>
              <div className={fx.positions} role="group" aria-label="Position">
                {POSITIONS.map((p) => {
                  const at = placeAt(p.id, half!);
                  const on = Math.abs(block.x - at.x) < 0.005 && Math.abs(block.y - at.y) < 0.005 && block.align === at.align;
                  return <button key={p.id} type="button" aria-label={p.label} aria-pressed={on} data-tip={p.label} onClick={() => set(at)}><i /></button>;
                })}
              </div>
            </div>
            <p className={styles.note}>On the picture: drag to move (it holds to the middle, the thirds, the margins and other blocks; {apple ? "⌘" : "Ctrl"} moves it freely), the side handles set the width, the corner the size, the round one turns it. Arrow keys nudge a chosen block, Shift for ten.</p>
          </Group>
        </>
      ) : design.texts.length ? (
        <p className={styles.note}>Pick a block above, or click one on the picture, to edit it.</p>
      ) : null}
    </>
  );
}
