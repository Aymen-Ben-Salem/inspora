"use client";

import Link from "next/link";
import type { Route } from "next";
import { type KeyboardEvent as ReactKeyboardEvent, type ReactNode, useCallback, useEffect, useMemo, useReducer, useRef, useState, useSyncExternalStore } from "react";
import { ChevronDown, ChevronRight, Ellipsis, ImageUp, Pause, Play, Plus, Redo2, Shuffle, Sparkles, Undo2, X, ArrowLeftRight } from "lucide-react";
import { EFFECT_GROUPS, EFFECTS, HOUSE_PRESETS, LOOKS, REMIX_PALETTES, WORK_PRESETS } from "@/features/tools/backgrounds/mockup-data";
import {
  type Design,
  type Frame,
  effectById,
  historyReducer,
  initialHistory,
  presetDesign,
  remixDesign,
  rgbToHex,
  luminance,
  shufflePalette,
  sortEffects,
  stackEffect,
} from "@/features/tools/backgrounds/mockup-state";
import { Option, OptionGroup, Picker, usePhone } from "../picker";
import { ColourEditor } from "./colour-editor";
import { ExportSheet } from "./export-sheet";
import type { Original } from "@/features/tools/backgrounds/originals";
import { SUGGESTED_EFFECTS } from "@/features/tools/backgrounds/mockup-renderer";
import { Stage, Still, paletteThumb } from "./stage";
import styles from "../tools.module.css";

type Section = "presets" | "shape" | "colours" | "effects";
const SECTIONS: [Section, string][] = [["presets", "Presets"], ["shape", "Shape"], ["colours", "Colours"], ["effects", "Effects"]];
// A few presets always in view, across the groups; the current one joins them when it isn't one.
const QUICK_PRESETS = ["folio", "cherry-soda", "shader-dial", "voltage", "lookaway-ios", "petal-haze"];
type PickerKind = "preset" | "shape" | "effect" | "frame" | null;

const FRAMES: [Frame, string, string][] = [
  ["fill", "Fill", "Any size"], ["16:9", "16:9", "Video, slides"], ["4:3", "4:3", "Slides"], ["1:1", "1:1", "Square post"], ["4:5", "4:5", "Portrait post"], ["9:16", "9:16", "Story, phone"],
];
const PLACEMENTS: [Frame, string, string][] = [
  ["hero", "Website hero", "With a headline"], ["card", "Card", "A payment card"], ["phone", "Phone", "Lock screen"], ["xhead", "X header", "With the profile"], ["signin", "Sign-in page", "Behind a login"], ["desktop", "Desktop", "With a dock"],
];
const GLYPH: Partial<Record<Frame, [number, number]>> = {
  fill: [18, 13], "16:9": [22, 12.5], "4:3": [18, 13.5], "1:1": [14, 14], "4:5": [12, 15], "9:16": [9, 16],
  hero: [22, 13], card: [20, 13], phone: [9, 16], xhead: [24, 9], signin: [21, 13], desktop: [21, 13],
};

/** A small outline in the frame's proportions; placements add a hint of what sits on them. */
function FrameGlyph({ frame }: { frame: Frame }) {
  let size = GLYPH[frame];
  if (!size) {
    const [w, h] = frame.split(":").map(Number);
    const r = w / h;
    size = r >= 22 / 16 ? [22, Math.max(6, 22 / r)] : [Math.max(6, 16 * r), 16];
  }
  return <i className={styles.glyph} data-frame={frame} style={{ width: size[0], height: size[1] }} aria-hidden="true" />;
}

/** Arrow keys move the checked frame's focus through the whole menu, top to bottom then the next column. */
function moveRadio(event: ReactKeyboardEvent<HTMLElement>) {
  const radios = [...event.currentTarget.querySelectorAll<HTMLElement>('[role="radio"]')];
  const index = radios.indexOf(document.activeElement as HTMLElement);
  if (index < 0) return;
  const step = { ArrowDown: 1, ArrowRight: 6, ArrowUp: -1, ArrowLeft: -6 }[event.key];
  if (!step) return;
  event.preventDefault();
  const next = radios[Math.max(0, Math.min(radios.length - 1, index + step))];
  radios.forEach((r) => (r.tabIndex = r === next ? 0 : -1));
  next.focus();
}

const frameName = (frame: Frame) => [...FRAMES, ...PLACEMENTS].find(([f]) => f === frame)?.[1] ?? frame.replace(":", " × ");

type Credit = { kind: "After" | "Started from" | "Shape after" | "Colours from"; title: string; creator: string; slug: string };

function creditsFor(design: Design): Credit[] {
  const credits: Credit[] = [];
  const work = WORK_PRESETS.find((p) => p.slug === design.presetSlug);
  if (work) {
    const sameLook = design.look === work.look;
    const sameCols = design.cols.join() === work.cols.join();
    if (sameLook || sameCols) credits.push({ kind: sameLook && sameCols ? "After" : "Started from", title: work.title, creator: work.creator, slug: work.slug });
  }
  const look = LOOKS.find((l) => l.id === design.look);
  const shapeWork = look?.after ? WORK_PRESETS.find((p) => p.slug === look.after) : undefined;
  if (shapeWork && shapeWork.slug !== work?.slug) credits.push({ kind: "Shape after", title: shapeWork.title, creator: shapeWork.creator, slug: shapeWork.slug });
  const palette = design.palette ? REMIX_PALETTES.find((p) => p.slug === design.palette) : undefined;
  if (palette && palette.cols.some((c) => design.cols.includes(c))) credits.push({ kind: "Colours from", title: palette.title, creator: `@${palette.handle}`, slug: palette.slug });
  return credits;
}

function presetLabel(slug: string) {
  return HOUSE_PRESETS.find((p) => p.slug === slug)?.title ?? WORK_PRESETS.find((p) => p.slug === slug)?.title ?? "Folio";
}

function Slider({ label, value, min = 0, max = 1, step = 0.01, onLive, onCommit }: { label: string; value: number; min?: number; max?: number; step?: number; onLive: (v: number) => void; onCommit: () => void }) {
  return (
    <label className={styles.slider}>
      <span className={styles.sliderLabel}>{label}</span>
      <input type="range" min={min} max={max} step={step} value={value} onChange={(e) => onLive(Number(e.target.value))} onPointerUp={onCommit} onKeyUp={onCommit} onBlur={onCommit} />
      <output>{value.toFixed(2)}</output>
    </label>
  );
}

function Swatches({ cols, small }: { cols: string[]; small?: boolean }) {
  return (
    <span className={styles.miniSwatches} data-small={small || undefined} aria-label={`Colours ${cols.join(", ")}`}>
      {cols.map((c, i) => <i key={i} style={{ background: c }} />)}
    </span>
  );
}

async function coloursFromImage(file: File, count: number): Promise<string[]> {
  const bitmap = await createImageBitmap(file);
  const canvas = document.createElement("canvas");
  canvas.width = 24;
  canvas.height = 24;
  const ctx = canvas.getContext("2d")!;
  ctx.drawImage(bitmap, 0, 0, 24, 24);
  const data = ctx.getImageData(0, 0, 24, 24).data;
  const pixels: string[] = [];
  for (let i = 0; i < data.length; i += 4) pixels.push(rgbToHex(data[i], data[i + 1], data[i + 2]));
  pixels.sort((a, b) => luminance(a) - luminance(b));
  return Array.from({ length: count }, (_, i) => pixels[Math.floor(((i + 0.5) / count) * pixels.length)]);
}

const REDUCED = "(prefers-reduced-motion: reduce)";
function subscribeReducedMotion(notify: () => void) {
  const query = window.matchMedia(REDUCED);
  query.addEventListener("change", notify);
  return () => query.removeEventListener("change", notify);
}

export function BackgroundsMockup({ originals }: { originals: Record<string, Original> }) {
  const [history, dispatch] = useReducer(historyReducer, undefined, initialHistory);
  const design = history.present;
  const phone = usePhone();
  const [section, setSection] = useState<Section>("presets"); // the phone's one open tab
  const [closed, setClosed] = useState<Section[]>([]); // desktop: every section starts open
  const [picker, setPicker] = useState<PickerKind>(null);
  const reducedMotion = useSyncExternalStore(subscribeReducedMotion, () => window.matchMedia(REDUCED).matches, () => false);
  const [playChoice, setPlaying] = useState<boolean | null>(null);
  const playing = playChoice ?? !reducedMotion; // reduced motion starts paused
  const [exportOpen, setExportOpen] = useState(false);
  const [viewOriginal, setViewOriginal] = useState(false);
  const [activeColour, setActiveColour] = useState<number | null>(null);
  const [openEffect, setOpenEffect] = useState<string | null>(null);
  const [followPointer, setFollowPointer] = useState(() => typeof window !== "undefined" && localStorage.getItem("inspora.tools.followPointer") === "1");
  const [toast, setToast] = useState<string | null>(null);
  const [custom, setCustom] = useState({ w: "1600", h: "900" });
  const imageInput = useRef<HTMLInputElement>(null);
  const sectionsRef = useRef<HTMLDivElement>(null);
  const presetTrigger = useRef<HTMLButtonElement>(null);
  const shapeTrigger = useRef<HTMLButtonElement>(null);
  const effectTrigger = useRef<HTMLButtonElement>(null);
  const frameTrigger = useRef<HTMLButtonElement>(null);

  const edit = useCallback((patch: Partial<Design>, live?: boolean) => dispatch({ type: "edit", patch, live }), []);
  const commit = useCallback(() => dispatch({ type: "commit" }), []);
  const say = useCallback((message: string) => setToast(message), []);
  const inert = useCallback((what: string) => say(`Mockup: ${what} isn't wired up yet.`), [say]);
  const closePicker = useCallback(() => setPicker(null), []);

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 2600);
    return () => clearTimeout(t);
  }, [toast]);

  // No visible scrollbar on the panel: a soft fade at the top or bottom says there is more to scroll to.
  useEffect(() => {
    const node = sectionsRef.current;
    if (!node) return;
    const update = () => {
      node.toggleAttribute("data-more-above", node.scrollTop > 2);
      node.toggleAttribute("data-more-below", node.scrollTop + node.clientHeight < node.scrollHeight - 2);
    };
    update();
    const resize = new ResizeObserver(update);
    resize.observe(node);
    for (const child of node.children) resize.observe(child);
    const mutations = new MutationObserver(() => {
      for (const child of node.children) resize.observe(child);
      update();
    });
    mutations.observe(node, { childList: true, subtree: true });
    node.addEventListener("scroll", update, { passive: true });
    return () => {
      resize.disconnect();
      mutations.disconnect();
      node.removeEventListener("scroll", update);
    };
  }, []);

  const shuffle = useCallback(() => {
    edit({ cols: shufflePalette(design), palette: null });
    setActiveColour(null);
  }, [design, edit]);

  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      const target = event.target as HTMLElement;
      if (target.closest("input:not([type=range]), textarea, [contenteditable=true]")) return;
      const mod = event.metaKey || event.ctrlKey;
      if (mod && event.key.toLowerCase() === "z") {
        event.preventDefault();
        dispatch({ type: event.shiftKey ? "redo" : "undo" });
      } else if (mod && event.key.toLowerCase() === "y") {
        event.preventDefault();
        dispatch({ type: "redo" });
      } else if (!mod && !event.altKey && event.key.toLowerCase() === "r" && !exportOpen) {
        shuffle();
      }
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [shuffle, exportOpen]);

  const credits = useMemo(() => creditsFor(design), [design]);
  const look = LOOKS.find((l) => l.id === design.look) ?? LOOKS[0];
  const work = WORK_PRESETS.find((p) => p.slug === design.presetSlug);
  const preset = useMemo(() => presetDesign(design.presetSlug), [design.presetSlug]);
  const edited = design.look !== preset.look || design.cols.join() !== preset.cols.join() || design.size !== preset.size || design.warp !== preset.warp || design.effects.length !== preset.effects.length;
  const creditLine = credits.map((c) => `${c.kind} ${c.title} by ${c.creator}`).join(" · ");
  const originalCredit = work && credits.find((c) => c.slug === work.slug);
  const original = work ? originals[work.slug] : undefined;

  const choosePreset = (slug: string) => {
    edit({ ...presetDesign(slug, design) });
    setViewOriginal(false);
    setActiveColour(null);
    if (phone) setPicker(null);
  };
  const chooseLook = (id: string) => {
    const next = LOOKS.find((l) => l.id === id)!;
    edit({ look: id, extra: next.extra?.value ?? 0.5 });
    if (phone) setPicker(null);
  };
  const toggleEffect = (id: string) => {
    const has = design.effects.some((e) => e.id === id);
    edit({ effects: has ? design.effects.filter((e) => e.id !== id) : sortEffects([...design.effects, stackEffect(id)]) });
    if (!has) setOpenEffect(null);
  };
  const setEffect = (id: string, patch: Partial<Design["effects"][number]>, live?: boolean) =>
    edit({ effects: design.effects.map((e) => (e.id === id ? { ...e, ...patch } : e)) }, live);

  const isOpen = (id: Section) => (phone ? section === id : !closed.includes(id));
  const toggle = (id: Section) => setClosed((list) => (list.includes(id) ? list.filter((x) => x !== id) : [...list, id]));

  const summary: Record<Section, ReactNode> = {
    presets: edited ? `Edited from ${presetLabel(design.presetSlug)}` : presetLabel(design.presetSlug),
    shape: look.name,
    colours: <Swatches cols={design.cols} small />,
    effects: design.effects.length ? design.effects.map((e) => effectById(e.id).name).join(", ") : "None",
  };

  const quick = QUICK_PRESETS.includes(design.presetSlug) ? QUICK_PRESETS : [design.presetSlug, ...QUICK_PRESETS.slice(0, 5)];
  const presetCount = HOUSE_PRESETS.filter((p) => p.shown).length + WORK_PRESETS.length;
  const lookDesign = { ...design, effects: [] };

  const body: Record<Section, ReactNode> = {
    presets: (
      <>
        <div className={styles.quickGrid} role="group" aria-label="Presets">
          {quick.map((slug) => {
            const w = WORK_PRESETS.find((p) => p.slug === slug);
            return (
              <button key={slug} type="button" className={styles.quickTile} aria-pressed={design.presetSlug === slug} aria-label={w ? `${w.title}, after ${w.creator}` : presetLabel(slug)} onClick={() => choosePreset(slug)}>
                <Still design={presetDesign(slug)} className={styles.tileThumb} />
                <span className={styles.tileName}>{presetLabel(slug)}</span>
              </button>
            );
          })}
        </div>
        <button ref={presetTrigger} type="button" className={styles.wideButton} aria-haspopup="dialog" aria-expanded={picker === "preset"} onClick={() => setPicker(picker === "preset" ? null : "preset")}>
          All presets <span className={styles.inline}>{presetCount}<ChevronRight size={14} aria-hidden="true" /></span>
        </button>
        {phone ? (
          <div className={styles.subhead}>
            <span>Your designs</span>
            <button type="button" className={styles.textButton} onClick={() => say("Mockup: saving to your Inspora account comes later.")}>Save this design</button>
          </div>
        ) : null}
      </>
    ),
    shape: (
      <>
        <button ref={shapeTrigger} type="button" className={styles.shapeButton} aria-haspopup="dialog" aria-expanded={picker === "shape"} aria-label={`Shape: ${look.name}. Change shape`} onClick={() => setPicker(picker === "shape" ? null : "shape")}>
          <Still design={lookDesign} className={styles.shapeThumb} width={160} height={112} />
          <span className={styles.currentText}><b>{look.name}</b><span>{look.about}</span></span>
          <ChevronRight size={16} aria-hidden="true" />
        </button>
        {look.cols && look.cols.join() !== design.cols.join() ? (
          <div className={styles.offer}>
            <Swatches cols={look.cols} small />
            <span>{look.name}’s own colours</span>
            <button type="button" className={styles.textButton} onClick={() => edit({ cols: [...look.cols!], locks: look.cols!.map(() => false), palette: null })}>Use</button>
          </div>
        ) : null}
        <Slider label="Size" value={design.size} min={0.5} max={2} onLive={(v) => edit({ size: v }, true)} onCommit={commit} />
        <Slider label="Warp" value={design.warp} onLive={(v) => edit({ warp: v }, true)} onCommit={commit} />
        <Slider label="Speed" value={design.speed} max={2} onLive={(v) => edit({ speed: v }, true)} onCommit={commit} />
        {look.extra ? <Slider label={look.extra.label} value={design.extra} onLive={(v) => edit({ extra: v }, true)} onCommit={commit} /> : null}
        <details className={styles.more}>
          <summary>Mirror, centre and more <ChevronDown size={14} aria-hidden="true" /></summary>
          <div className={styles.field}>
            <span className={styles.fieldLabel}>Mirror</span>
            <div className={styles.segmented}>
              <button type="button" aria-pressed={design.mirrorX} onClick={() => edit({ mirrorX: !design.mirrorX })}>Left–right</button>
              <button type="button" aria-pressed={design.mirrorY} onClick={() => edit({ mirrorY: !design.mirrorY })}>Top–bottom</button>
            </div>
          </div>
          <label className={styles.switchRow}>
            <span>Follow the pointer<small>Kept on this device, not in the design.</small></span>
            <input type="checkbox" role="switch" checked={followPointer} onChange={(e) => { setFollowPointer(e.target.checked); localStorage.setItem("inspora.tools.followPointer", e.target.checked ? "1" : "0"); }} />
          </label>
          <div className={styles.actionRow}>
            <button type="button" className={styles.textButton} onClick={() => edit({ seed: (design.seed + 1) % 32 })}>Rearrange</button>
            <button type="button" className={styles.textButton} disabled={!design.centre[0] && !design.centre[1]} onClick={() => edit({ centre: [0, 0] })}>Reset centre</button>
          </div>
          {look.after ? (() => {
            const w = WORK_PRESETS.find((p) => p.slug === look.after);
            return w ? <p className={styles.note}>Shape after <Link href={`/posts/${w.slug}` as Route}>{w.title}</Link> by {w.creator}</p> : null;
          })() : null}
        </details>
      </>
    ),
    colours: (
      <>
        <div className={styles.swatchRow} role="group" aria-label="Colours">
          {design.cols.map((col, i) => (
            <button
              key={i}
              type="button"
              className={styles.swatch}
              style={{ background: col }}
              aria-label={`Colour ${i + 1}, ${col}${design.locks[i] ? ", locked" : ""}`}
              aria-expanded={activeColour === i}
              data-locked={design.locks[i] || undefined}
              onClick={() => setActiveColour(activeColour === i ? null : i)}
            />
          ))}
          {design.cols.length < 6 ? (
            <button type="button" className={`${styles.swatch} ${styles.addSwatch}`} aria-label="Add a colour" onClick={() => { edit({ cols: [...design.cols, design.cols.at(-1)!], locks: [...design.locks, false] }); setActiveColour(design.cols.length); }}>
              <Plus size={16} aria-hidden="true" />
            </button>
          ) : null}
        </div>
        {activeColour !== null && design.cols[activeColour] ? (
          <ColourEditor
            key={`${activeColour}-${history.past.length}`}
            colour={design.cols[activeColour]}
            locked={design.locks[activeColour]}
            canRemove={design.cols.length > 2}
            onLive={(hex) => edit({ cols: design.cols.map((c, i) => (i === activeColour ? hex : c)) }, true)}
            onCommit={commit}
            onToggleLock={() => edit({ locks: design.locks.map((l, i) => (i === activeColour ? !l : l)) })}
            onRemove={() => { edit({ cols: design.cols.filter((_, i) => i !== activeColour), locks: design.locks.filter((_, i) => i !== activeColour) }); setActiveColour(null); }}
          />
        ) : null}
        <div className={styles.actionRow}>
          <button type="button" className={styles.textButton} onClick={shuffle}><Shuffle size={14} aria-hidden="true" />Shuffle <kbd>R</kbd></button>
          <button type="button" className={styles.textButton} onClick={() => edit({ cols: [...design.cols].reverse(), locks: [...design.locks].reverse() })}><ArrowLeftRight size={14} aria-hidden="true" />Reverse</button>
          <button type="button" className={styles.textButton} onClick={() => imageInput.current?.click()}><ImageUp size={14} aria-hidden="true" />From image</button>
          <input
            ref={imageInput}
            type="file"
            accept="image/*"
            hidden
            onChange={async (event) => {
              const file = event.target.files?.[0];
              event.target.value = "";
              if (!file) return;
              try {
                const cols = await coloursFromImage(file, design.cols.length);
                edit({ cols, locks: cols.map(() => false), palette: null });
                say("Colours taken from your image. It never left this device.");
              } catch { say("That image couldn't be read."); }
            }}
          />
        </div>
      </>
    ),
    effects: (
      <>
        {design.effects.length ? (
          <ol className={styles.effectList} aria-label="Effects, in the order they apply">
            {design.effects.map((stacked) => {
              const effect = effectById(stacked.id);
              const expanded = openEffect === stacked.id;
              return (
                <li key={stacked.id}>
                  <div className={styles.effectHead}>
                    <b>{effect.name}</b>
                    <span>{effect.group}{SUGGESTED_EFFECTS.has(effect.id) ? "" : " · not drawn in the mockup"}</span>
                    {effect.b || effect.modes.length ? (
                      <button type="button" className={styles.iconButton} aria-expanded={expanded} aria-label={`${effect.name} settings`} onClick={() => setOpenEffect(expanded ? null : stacked.id)}><Ellipsis size={16} aria-hidden="true" /></button>
                    ) : null}
                    <button type="button" className={styles.iconButton} aria-label={`Remove ${effect.name}`} onClick={() => toggleEffect(stacked.id)}><X size={16} aria-hidden="true" /></button>
                  </div>
                  <Slider label={effect.a.label} value={stacked.a} onLive={(v) => setEffect(stacked.id, { a: v }, true)} onCommit={commit} />
                  {expanded ? (
                    <div className={styles.effectMore}>
                      {effect.b ? <Slider label={effect.b.label} value={stacked.b} onLive={(v) => setEffect(stacked.id, { b: v }, true)} onCommit={commit} /> : null}
                      {effect.modes.map((mode, m) => (
                        <div key={mode.label} className={styles.field}>
                          <span className={styles.fieldLabel}>{mode.label}</span>
                          <div className={styles.segmented} role="radiogroup" aria-label={mode.label}>
                            {mode.options.map((option, o) => (
                              <button key={option} type="button" role="radio" aria-checked={stacked.modes[m] === o} onClick={() => setEffect(stacked.id, { modes: stacked.modes.map((v, k) => (k === m ? o : v)) })}>{option}</button>
                            ))}
                          </div>
                        </div>
                      ))}
                    </div>
                  ) : null}
                </li>
              );
            })}
          </ol>
        ) : null}
        <button ref={effectTrigger} type="button" className={styles.wideButton} aria-haspopup="dialog" aria-expanded={picker === "effect"} onClick={() => setPicker(picker === "effect" ? null : "effect")}>
          <span className={styles.inline}><Plus size={14} aria-hidden="true" />Add effect</span><span className={styles.inline}>{EFFECTS.length}<ChevronRight size={14} aria-hidden="true" /></span>
        </button>
      </>
    ),
  };

  const firstFocusable = <T,>(items: T[], selected: (item: T) => boolean) => {
    const i = items.findIndex(selected);
    return i < 0 ? 0 : i;
  };
  const presetGroups: { label: string; items: { slug: string; title: string; cols: string[]; by?: string }[] }[] = [
    ...(["Studio", "Grain", "Bold"] as const).map((group) => ({ label: `Inspora · ${group}`, items: HOUSE_PRESETS.filter((p) => p.shown && p.group === group) })),
    { label: "After works on Inspora", items: WORK_PRESETS.map((p) => ({ ...p, by: p.creator })) },
  ];
  const pickFrame = (frame: Frame) => {
    edit({ frame });
    setPicker(null);
    frameTrigger.current?.focus();
  };
  const frameOption = ([frame, name, use]: [Frame, string, string]) => (
    <button key={frame} type="button" role="radio" aria-checked={design.frame === frame} tabIndex={design.frame === frame || (frame === "fill" && !FRAMES.concat(PLACEMENTS).some(([f]) => f === design.frame)) ? 0 : -1} onClick={() => pickFrame(frame)}>
      <span className={styles.glyphBox}><FrameGlyph frame={frame} /></span>
      <span className={styles.frameText}>{name}<small>{use}</small></span>
    </button>
  );

  return (
    <div className={styles.editor} data-phone={phone || undefined}>
      <div className={styles.toolbar} role="toolbar" aria-label="Design">
        <div className={styles.anchor}>
          <button ref={frameTrigger} type="button" className={styles.toolButton} aria-haspopup="dialog" aria-expanded={picker === "frame"} aria-label={`Frame: ${frameName(design.frame)}`} onClick={() => setPicker(picker === "frame" ? null : "frame")}>
            <span className={styles.glyphBox}><FrameGlyph frame={design.frame} /></span>{frameName(design.frame)}<ChevronDown size={14} aria-hidden="true" />
          </button>
          <Picker open={picker === "frame"} onClose={closePicker} title="Frame" description="Export sizes follow the frame." className={styles.popFrame} returnFocus={frameTrigger} bare>
            <div className={styles.frameMenu}>
              <div className={styles.frameCols} role="radiogroup" aria-label="Frame" onKeyDown={moveRadio}>
                <div className={styles.frameCol}><p className={styles.frameHead}>Frame</p>{FRAMES.map(frameOption)}</div>
                <div className={styles.frameCol}><p className={styles.frameHead}>In use</p>{PLACEMENTS.map(frameOption)}</div>
              </div>
              <form className={styles.customSize} onSubmit={(event) => {
                event.preventDefault();
                const w = Math.max(64, Math.min(8192, Number(custom.w) || 0)), h = Math.max(64, Math.min(8192, Number(custom.h) || 0));
                pickFrame(`${w}:${h}` as Frame);
              }}>
                <p className={styles.frameHead}>Custom</p>
                <label><input aria-label="Width in pixels" inputMode="numeric" value={custom.w} onChange={(e) => setCustom({ ...custom, w: e.target.value.replace(/\D/g, "") })} /><span aria-hidden="true">W</span></label>
                <span aria-hidden="true">×</span>
                <label><input aria-label="Height in pixels" inputMode="numeric" value={custom.h} onChange={(e) => setCustom({ ...custom, h: e.target.value.replace(/\D/g, "") })} /><span aria-hidden="true">H</span></label>
                <button type="submit" className={styles.textButton}>Use</button>
              </form>
            </div>
          </Picker>
        </div>
        <span className={styles.divider} aria-hidden="true" />
        <button type="button" className={styles.toolButton} data-icon aria-label="Undo" title="Undo (⌘Z)" disabled={!history.past.length && !history.draftBase} onClick={() => dispatch({ type: "undo" })}><Undo2 size={16} aria-hidden="true" /></button>
        <button type="button" className={styles.toolButton} data-icon aria-label="Redo" title="Redo (⇧⌘Z)" disabled={!history.future.length} onClick={() => dispatch({ type: "redo" })}><Redo2 size={16} aria-hidden="true" /></button>
        <span className={styles.divider} aria-hidden="true" />
        <button type="button" className={styles.toolButton} data-label-on-desktop aria-label="Remix: a new shape, colours and effects" onClick={() => { edit(remixDesign(design)); setActiveColour(null); }}><Sparkles size={16} aria-hidden="true" /><span>Remix</span></button>
        <button type="button" className={styles.toolButton} data-label-on-desktop aria-label="Shuffle colours (R)" onClick={shuffle}><Shuffle size={16} aria-hidden="true" /><span>Shuffle</span></button>
        <span className={styles.spacer} />
        {!phone ? <button type="button" className={styles.textButton} data-save onClick={() => say("Mockup: saving to your Inspora account comes later.")}>Save</button> : null}
        <button type="button" className={styles.primary} onClick={() => setExportOpen(true)}>Export</button>
      </div>

      <div className={styles.work}>
        <div className={styles.stageWrap}>
          <Stage
            design={design}
            playing={playing}
            onCentre={(centre) => edit({ centre }, true)}
            onCentreCommit={commit}
          />
          {viewOriginal && work ? (
            <div className={styles.original} style={paletteThumb(work.cols)}>
              {original?.type === "video" ? (
                <video className={styles.originalMedia} src={original.src} poster={original.poster} autoPlay muted loop playsInline aria-label={original.alt} />
              ) : original ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img className={styles.originalMedia} src={original.src} alt={original.alt} />
              ) : null}
              <p className={styles.originalCredit}>
                <span><b>{work.title}</b> by {work.creator}</span>
                <Link href={`/posts/${work.slug}` as Route}>Open on Inspora</Link>
              </p>
            </div>
          ) : null}
        </div>
        <div className={styles.caption} aria-live="polite">
          <span className={styles.captionTitle}>
            {edited ? `Edited from ${presetLabel(design.presetSlug)}` : presetLabel(design.presetSlug)}
          </span>
          <span className={styles.captionCredit}>{creditLine || (work ? "" : "Inspora preset")}</span>
          {originalCredit ? (
            <button type="button" className={styles.originalButton} aria-pressed={viewOriginal} onClick={() => setViewOriginal(!viewOriginal)}>
              {original && !viewOriginal ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={original.poster ?? (original.type === "image" ? original.src : undefined)} alt="" />
              ) : null}
              {viewOriginal ? "Back to yours" : "View original"}
            </button>
          ) : null}
          <button type="button" className={styles.iconButton} data-play aria-label={playing ? "Pause" : "Play"} onClick={() => setPlaying(!playing)}>{playing ? <Pause size={16} aria-hidden="true" /> : <Play size={16} aria-hidden="true" />}</button>
        </div>
      </div>

      <aside className={styles.panel} aria-label="Edit the background">
        <div className={styles.panelHead}>
          <h1 className={styles.panelTitle}>Moving Backgrounds</h1>
        </div>
        <div ref={sectionsRef} className={styles.sections}>
          {SECTIONS.map(([id, label]) => (
            <section key={id} className={styles.section} data-open={isOpen(id) || undefined} aria-labelledby={`section-${id}`}>
              <h2 className={styles.sectionHeading}>
                <button type="button" id={`section-${id}`} aria-expanded={isOpen(id)} aria-controls={`section-${id}-body`} onClick={() => toggle(id)}>
                  <span>{label}</span>
                  {!isOpen(id) ? <span className={styles.sectionValue}>{summary[id]}</span> : null}
                  <ChevronDown size={14} aria-hidden="true" />
                </button>
              </h2>
              {isOpen(id) ? <div id={`section-${id}-body`} className={styles.sectionBody}>{body[id]}</div> : null}
            </section>
          ))}
        </div>
        <nav className={styles.tabBar} aria-label="Edit sections">
          {SECTIONS.map(([id, label]) => (
            <button key={id} type="button" aria-current={section === id || undefined} onClick={() => setSection(id)}>{label}</button>
          ))}
        </nav>
      </aside>

      <Picker open={picker === "preset"} onClose={closePicker} title="Presets" description="Inspora’s own, and ones made after works on Inspora." className={styles.popBeside} returnFocus={presetTrigger}>
        {presetGroups.map((group) => (
          <OptionGroup key={group.label} label={group.label}>
            {group.items.map((p, i) => (
              <Option key={p.slug} label={p.by ? `${p.title}, after ${p.by}` : p.title} selected={design.presetSlug === p.slug} focusable={i === firstFocusable(group.items, (x) => x.slug === design.presetSlug)} onSelect={() => choosePreset(p.slug)}>
                <Still design={presetDesign(p.slug)} className={styles.tileThumb} />
                <span className={styles.tileName}>{p.title}</span>
                {p.by ? <span className={styles.tileMeta}>{p.by}</span> : null}
              </Option>
            ))}
          </OptionGroup>
        ))}
      </Picker>

      <Picker open={picker === "shape"} onClose={closePicker} title="Shape" description="The moving form under your colours. Each shape has its own setting." className={styles.popBeside} returnFocus={shapeTrigger}>
        {(["Light", "Glow"] as const).map((group) => {
          const items = LOOKS.filter((l) => l.group === group);
          return (
            <OptionGroup key={group} label={group}>
              {items.map((l, i) => (
                <Option key={l.id} label={`${l.name}: ${l.about}`} selected={design.look === l.id} focusable={i === firstFocusable(items, (x) => x.id === design.look)} onSelect={() => chooseLook(l.id)}>
                  <Still design={{ ...lookDesign, look: l.id, cols: l.cols ?? design.cols, extra: l.extra?.value ?? 0.5 }} className={styles.tileThumb} />
                  <span className={styles.tileName}>{l.name}</span>
                  {l.after ? <span className={styles.tileMeta}>after {WORK_PRESETS.find((p) => p.slug === l.after)?.creator}</span> : null}
                </Option>
              ))}
            </OptionGroup>
          );
        })}
      </Picker>

      <Picker open={picker === "effect"} onClose={closePicker} title="Effects" description="Pick to add, pick again to remove. They stack in a fixed order. In this mockup only Bloom, Prism, Vignette, Pixels, Halftone, Dither, Scan and Grain are drawn." className={styles.popBeside} returnFocus={effectTrigger}>
        {EFFECT_GROUPS.map((group) => {
          const items = EFFECTS.filter((e) => e.group === group);
          return (
            <OptionGroup key={group} label={group} multiple columns="names">
              {items.map((e, i) => {
                const on = design.effects.some((s) => s.id === e.id);
                return (
                  <Option key={e.id} selected={on} focusable={i === 0} onSelect={() => toggleEffect(e.id)}>
                    <span className={styles.tileName}>{e.name}</span>
                    <span className={styles.tileMeta}>{e.modes[0] ? e.modes[0].options.slice(0, 3).join(" · ") : e.b ? `${e.a.label}, ${e.b.label}` : e.a.label}</span>
                  </Option>
                );
              })}
            </OptionGroup>
          );
        })}
      </Picker>

      <ExportSheet open={exportOpen} onClose={() => setExportOpen(false)} design={design} credits={creditLine} onInert={inert} />
      <div className={styles.toast} role="status" aria-live="polite" data-show={toast ? true : undefined}>{toast}</div>
    </div>
  );
}
