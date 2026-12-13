"use client";

import { type ReactNode, type RefObject, useCallback, useRef, useState } from "react";
import { AlignCenter, AlignLeft, AlignRight, ChevronDown, Plus, Trash2 } from "lucide-react";
import { MAX_TEXT_LENGTH, MAX_TEXTS, TEXT_PLACEMENTS, type TextBlock, updateText } from "@/features/tools/effects/design";
import type { TextBox } from "@/features/tools/effects/engine";
import { FONT_GROUPS, FONTS, fontById, snapWeight, type TextFont, weightsOf } from "@/features/tools/effects/text/fonts";
import { estimateBox, placeAt, POSITIONS, turnedShare } from "@/features/tools/effects/text/layout";
import { LOOK_RANGES, type TextEffect } from "@/features/tools/effects/text/look";
import { ColourPicker } from "../colour-picker";
import { MenuHighlight } from "../menu-highlight";
import { chooseRadio, Group, OWN_DISABLED_STATE, Option, OptionGroup, Picker } from "../picker";
import styles from "../tools.module.css";
import { Slider, Toggle } from "./controls";
import type { EditorApi } from "./editor-api";
import { nameFamily, useFontName } from "./fonts";
import fx from "./effects.module.css";

// The Text panel (user, 2026-12-12, after the text panel of ascii-magic.com's editor): the blocks as tabs, then the
// picked block in the order a block is made: its words and placement, its type, where it sits, then the effects round
// its letters, each switched on where it is. Each part is a grey card as in the other tabs (user, 2026-12-13: one
// card for all of it looked like a giant grey block), every setting on the sliders' label column.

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

/** Which colour is open: the letters' or an effect's. */
type ColourRole = "text" | TextEffect;

/** A family's name set in itself, its subset loaded once it is in view. */
function FontName({ font, media, className }: { font: TextFont; media: string; className?: string }) {
  const ref = useFontName<HTMLSpanElement>(font, media);
  return <span ref={ref} className={className} style={{ fontFamily: nameFamily(font) }}>{font.family}</span>;
}

/** A setting's name on the card's label column, its control beside it. */
function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className={fx.menuRow}>
      <span className={styles.fieldLabel} aria-hidden="true">{label}</span>
      {children}
    </div>
  );
}

/** A colour on the label column: its swatch and code, opening the picker under it. */
function ColourRow({ label, name, colour, open, onOpen, onLive, onClose, onCancel }: { label: string; name: string; colour: string; open: boolean; onOpen: () => void; onLive: (hex: string) => void; onClose: () => void; onCancel: () => void }) {
  return (
    <>
      <Row label={label}>
        <button type="button" className={fx.colourButton} aria-expanded={open} aria-label={`${name}, ${colour}`} onClick={onOpen}>
          <i style={{ background: colour }} />
          {colour.toUpperCase()}
        </button>
      </Row>
      {open ? <ColourPicker colour={colour} onLive={onLive} onCancel={onCancel} onDone={onClose} /> : null}
    </>
  );
}

/** Choices on the label column as a switch of buttons. */
function Choices<T extends string>({ label, value, options, onChange }: { label: string; value: T; options: readonly { value: T; label: ReactNode; name: string }[]; onChange: (value: T) => void }) {
  return (
    <Row label={label}>
      <div className={styles.segmented} role="radiogroup" aria-label={label} data-count={options.length} onKeyDown={chooseRadio}>
        {options.map((o) => (
          <button key={o.value} type="button" role="radio" aria-checked={o.value === value} aria-label={o.name} tabIndex={o.value === value ? 0 : -1} onClick={() => onChange(o.value)}>
            {o.label}
          </button>
        ))}
      </div>
    </Row>
  );
}

/** How near the 200 characters' limit the count is said to screen readers. */
const NEAR_LIMIT = 20;

/** A length in type sizes as its slider shows it: hundredths of the type's size. */
const hundredths = (value: number) => Math.round(value * 100);

/** The Text panel: up to four blocks; the picked one's words, placement, type, place and effects. */
export function TextPanel({ api, selected, onSelect, textArea, onAdd, onDelete, boxes, aspect, media }: Props) {
  const { design } = api;
  const block = design.texts.find((t) => t.id === selected) ?? null;
  const [fontOpen, setFontOpen] = useState(false);
  const [colourOpen, setColourOpen] = useState<ColourRole | null>(null);
  const fontButton = useRef<HTMLButtonElement>(null);
  const { endTrial } = api;
  const closeFont = useCallback(() => {
    setFontOpen(false);
    endTrial();
  }, [endTrial]);
  if (!block) {
    return (
      <>
        <TextTabs api={api} selected={selected} onSelect={onSelect} onAdd={onAdd} />
        {design.texts.length ? <p className={styles.note}>Pick a block above, or click one on the picture, to edit it.</p> : null}
      </>
    );
  }

  const set = (patch: Partial<TextBlock>, live?: boolean) => api.change({ kind: "text", text: block.id, patch }, live);
  /** A change to one of the block's effects. */
  const setEffect = <E extends TextEffect>(effect: E, patch: Partial<TextBlock[E]>, live?: boolean) => set({ [effect]: { ...block[effect], ...patch } } as Partial<TextBlock>, live);
  const colourProps = (role: ColourRole, colour: string, onLive: (hex: string) => void) => ({
    colour,
    open: colourOpen === role,
    onOpen: () => setColourOpen(colourOpen === role ? null : role),
    onLive,
    onClose: () => {
      api.commit();
      setColourOpen(null);
    },
    // Escape puts the colour back as it was: the visit leaves no step
    onCancel: () => {
      api.cancel();
      setColourOpen(null);
    },
  });
  const font = fontById(block.font);
  const weights = font ? weightsOf(font) : [];
  // where each position puts the block: its turned box against the margin, as the engine laid it out
  const half = turnedShare(boxes.find((b) => b.id === block.id) ?? estimateBox(block), block.rotate, aspect);
  const showsEffect = design.layers.some((l) => !l.hidden && l.opacity > 0);
  // Over needs no word; In and Inside say what they do (the user, 2026-12-13)
  const about = TEXT_PLACEMENTS.find((p) => p.id === block.placement)?.about;
  const inside = block.placement === "inside";
  const R = LOOK_RANGES;
  const pickFont = (f: TextFont) => ({ font: f.id, weight: snapWeight(f, block.weight) });
  const { shadow, glow, outline, background } = block;
  const length = [...block.text].length;

  return (
    <>
      <TextTabs api={api} selected={selected} onSelect={onSelect} onAdd={onAdd} />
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
          <textarea ref={textArea} className={styles.hexField} rows={3} value={block.text} maxLength={MAX_TEXT_LENGTH} onChange={(e) => set({ text: e.target.value }, true)} onBlur={api.commit} />
          <small aria-hidden="true">{length} / {MAX_TEXT_LENGTH}</small>
          {/* said only near the limit, not with every key */}
          <span className={styles.srOnly} role="status">{length >= MAX_TEXT_LENGTH - NEAR_LIMIT ? `${MAX_TEXT_LENGTH - length} characters left` : ""}</span>
        </label>
        <Choices label="Placement" value={block.placement} options={TEXT_PLACEMENTS.map((p) => ({ value: p.id, label: p.label, name: p.label }))} onChange={(placement) => set({ placement })} />
        {about ? (
          <p className={fx.sheetTip}>
            {about}
            {!showsEffect ? " Add an effect to see it." : null}
          </p>
        ) : null}
      </Group>

      <Group title="Type">
        <div className={fx.fontRow}>
          <Row label="Font">
            <button ref={fontButton} type="button" className={`${styles.menuSelectButton} ${fx.fontButton}`} aria-haspopup="dialog" aria-expanded={fontOpen} aria-label={`Font: ${font?.family}. Choose another`} onClick={() => (fontOpen ? closeFont() : setFontOpen(true))}>
              {font ? <FontName font={font} media={media} /> : null}
              <ChevronDown size={14} aria-hidden="true" />
            </button>
          </Row>
          <Picker open={fontOpen} onClose={closeFont} title="Fonts" description="82 open-licence fonts, loaded only when a block uses one." className={`${styles.popMenu} ${fx.fontMenu}`} returnFocus={fontButton} bare>
            <div className={styles.menuList}>
              {api.phone ? null : <MenuHighlight />}
              {FONT_GROUPS.map((group) => {
                const fonts = FONTS.filter((f) => f.group === group.id);
                return (
                  <OptionGroup key={group.id} label={group.label} count={fonts.length} columns="list" onPreviewEnd={api.leaveTrial}>
                    {fonts.map((f, i) => (
                      <Option
                        key={f.id}
                        label={f.family}
                        selected={f.id === block.font}
                        focusable={fonts.some((x) => x.id === block.font) ? f.id === block.font : i === 0}
                        // the sheet covers the stage on a phone: nothing to try there
                        onPreview={api.phone ? undefined : () => api.tryOn(f.family, updateText(design, block.id, pickFont(f)))}
                        onSelect={() => {
                          api.endTrial();
                          set(pickFont(f));
                          setFontOpen(false);
                          fontButton.current?.focus();
                        }}
                      >
                        <FontName font={f} media={media} className={styles.listName} />
                        <span className={styles.listMeta}>{f.cut === "variable" ? `${f.weights[0]}–${f.weights[1]}` : f.cut.join(" · ")}</span>
                      </Option>
                    ))}
                  </OptionGroup>
                );
              })}
            </div>
          </Picker>
        </div>
        {weights.length > 1 ? <Slider label="Weight" value={block.weight} min={weights[0]} max={weights[weights.length - 1]} step={weights[1] - weights[0]} onLive={(v) => set({ weight: v }, true)} onCommit={api.commit} /> : null}
        <Slider label="Size" value={Math.round(block.size * 1000) / 10} min={2} max={60} step={0.5} unit="%" onLive={(v) => set({ size: v / 100 }, true)} onCommit={api.commit} />
        <Slider label="Spacing" name="Letter spacing" value={block.spacing} min={-0.1} max={0.5} step={0.01} onLive={(v) => set({ spacing: v }, true)} onCommit={api.commit} />
        <Slider label="Line height" value={block.line} min={0.7} max={2} step={0.01} onLive={(v) => set({ line: v }, true)} onCommit={api.commit} />
        <Choices
          label="Align"
          value={block.align}
          options={[
            { value: "left", name: "Left", label: <AlignLeft size={14} aria-hidden="true" /> },
            { value: "center", name: "Centre", label: <AlignCenter size={14} aria-hidden="true" /> },
            { value: "right", name: "Right", label: <AlignRight size={14} aria-hidden="true" /> },
          ]}
          onChange={(align) => set({ align })}
        />
        <Choices
          label="Case"
          value={block.upper ? "upper" : "typed"}
          options={[
            { value: "typed", name: "As typed", label: "Aa" },
            { value: "upper", name: "Capitals", label: "AA" },
          ]}
          onChange={(c) => set({ upper: c === "upper" })}
        />
        <ColourRow label="Colour" name="Colour" {...colourProps("text", block.colour, (hex) => set({ colour: hex }, true))} />
        <Slider label="Opacity" value={Math.round(block.opacity * 100)} min={0} max={100} step={1} unit="%" onLive={(v) => set({ opacity: v / 100 }, true)} onCommit={api.commit} />
      </Group>

      <Group title="Place">
        <Row label="Position">
          <div className={fx.positions} role="group" aria-label="Position">
            {POSITIONS.map((p) => {
              const at = placeAt(p.id, half);
              const on = Math.abs(block.x - at.x) < 0.005 && Math.abs(block.y - at.y) < 0.005 && block.align === at.align;
              return <button key={p.id} type="button" aria-label={p.label} aria-pressed={on} data-tip={p.label} onClick={() => set(at)}><i /></button>;
            })}
          </div>
        </Row>
        <Slider label="Rotation" value={Math.round(block.rotate)} min={-180} max={180} step={1} unit="°" onLive={(v) => set({ rotate: v }, true)} onCommit={api.commit} />
      </Group>

      <Group title="Effects">
        {inside ? (
          <p className={fx.sheetTip}>Inside, the letters are a window onto the effect, so they take no shadow, glow, outline or background. Pick Over or In for those.</p>
        ) : (
          <>
            <div className={fx.effect}>
              <Toggle label="Shadow" checked={shadow.on} onChange={(on) => setEffect("shadow", { on })} />
              {shadow.on ? (
                <>
                  <Slider label="X offset" name="Shadow X offset" value={hundredths(shadow.x)} min={R.shadow.x.min * 100} max={R.shadow.x.max * 100} step={1} onLive={(v) => setEffect("shadow", { x: v / 100 }, true)} onCommit={api.commit} />
                  <Slider label="Y offset" name="Shadow Y offset" value={hundredths(shadow.y)} min={R.shadow.y.min * 100} max={R.shadow.y.max * 100} step={1} onLive={(v) => setEffect("shadow", { y: v / 100 }, true)} onCommit={api.commit} />
                  <Slider label="Blur" name="Shadow blur" value={hundredths(shadow.blur)} min={0} max={R.shadow.blur.max * 100} step={1} onLive={(v) => setEffect("shadow", { blur: v / 100 }, true)} onCommit={api.commit} />
                  <ColourRow label="Colour" name="Shadow colour" {...colourProps("shadow", shadow.colour, (hex) => setEffect("shadow", { colour: hex }, true))} />
                  <Slider label="Opacity" name="Shadow opacity" value={hundredths(shadow.opacity)} min={0} max={100} step={1} unit="%" onLive={(v) => setEffect("shadow", { opacity: v / 100 }, true)} onCommit={api.commit} />
                </>
              ) : null}
            </div>
            <div className={fx.effect}>
              <Toggle label="Glow" checked={glow.on} onChange={(on) => setEffect("glow", { on })} />
              {glow.on ? (
                <>
                  <Slider label="Size" name="Glow size" value={hundredths(glow.size)} min={0} max={R.glow.size.max * 100} step={1} onLive={(v) => setEffect("glow", { size: v / 100 }, true)} onCommit={api.commit} />
                  <Slider label="Strength" name="Glow strength" value={hundredths(glow.strength)} min={0} max={100} step={1} unit="%" onLive={(v) => setEffect("glow", { strength: v / 100 }, true)} onCommit={api.commit} />
                  <ColourRow label="Colour" name="Glow colour" {...colourProps("glow", glow.colour, (hex) => setEffect("glow", { colour: hex }, true))} />
                </>
              ) : null}
            </div>
            <div className={fx.effect}>
              <Toggle label="Outline" checked={outline.on} onChange={(on) => setEffect("outline", { on })} />
              {outline.on ? (
                <>
                  <Slider label="Width" name="Outline width" value={hundredths(outline.width)} min={0} max={R.outline.width.max * 100} step={1} onLive={(v) => setEffect("outline", { width: v / 100 }, true)} onCommit={api.commit} />
                  <ColourRow label="Colour" name="Outline colour" {...colourProps("outline", outline.colour, (hex) => setEffect("outline", { colour: hex }, true))} />
                </>
              ) : null}
            </div>
            <div className={fx.effect}>
              <Toggle label="Background" checked={background.on} onChange={(on) => setEffect("background", { on })} />
              {background.on ? (
                <>
                  <Slider label="Padding" name="Background padding" value={hundredths(background.padding)} min={0} max={R.background.padding.max * 100} step={1} onLive={(v) => setEffect("background", { padding: v / 100 }, true)} onCommit={api.commit} />
                  <Slider label="Corners" name="Background corners" value={hundredths(background.radius)} min={0} max={R.background.radius.max * 100} step={1} onLive={(v) => setEffect("background", { radius: v / 100 }, true)} onCommit={api.commit} />
                  <ColourRow label="Colour" name="Background colour" {...colourProps("background", background.colour, (hex) => setEffect("background", { colour: hex }, true))} />
                  <Slider label="Opacity" name="Background opacity" value={hundredths(background.opacity)} min={0} max={100} step={1} unit="%" onLive={(v) => setEffect("background", { opacity: v / 100 }, true)} onCommit={api.commit} />
                </>
              ) : null}
            </div>
          </>
        )}
      </Group>
    </>
  );
}

/** The blocks as tabs, numbered (Text 1, Text 2…: the user, 2026-12-13), under a heading that adds another. */
function TextTabs({ api, selected, onSelect, onAdd }: { api: EditorApi; selected: string | null; onSelect: (id: string | null) => void; onAdd: () => void }) {
  const { texts } = api.design;
  return (
    <div className={styles.group}>
      <div className={styles.sectionHead}>
        <h3>{`Your text${texts.length ? ` · ${texts.length} of ${MAX_TEXTS}` : ""}`}</h3>
        <button type="button" className={styles.headAction} {...OWN_DISABLED_STATE} disabled={texts.length >= MAX_TEXTS} onClick={onAdd} aria-keyshortcuts="T" data-add-text>
          <Plus size={14} aria-hidden="true" />Add text
        </button>
      </div>
      {texts.length ? (
        <div className={fx.textTabs} role="listbox" aria-label="Text blocks" aria-orientation="horizontal">
          {texts.map((t, i) => (
            <button key={t.id} type="button" role="option" aria-selected={t.id === selected} className={fx.textTab} title={t.text} data-text-tab={t.id} onClick={() => onSelect(t.id)}>
              Text {i + 1}
            </button>
          ))}
        </div>
      ) : (
        <p className={styles.note}>No text yet. Add a block to write on your picture: up to four, of 200 characters each. <kbd className={fx.kbd}>T</kbd> adds one.</p>
      )}
    </div>
  );
}
