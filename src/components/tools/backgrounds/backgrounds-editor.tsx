"use client";

import Link from "next/link";
import type { Route } from "next";
import {
  type CSSProperties,
  type DragEvent as ReactDragEvent,
  type KeyboardEvent as ReactKeyboardEvent,
  type MouseEvent as ReactMouseEvent,
  type ReactNode,
  type RefObject,
  useCallback,
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useMemo,
  useReducer,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import {
  type LucideIcon,
  ArrowLeftRight,
  Bookmark,
  Check,
  ChevronDown,
  Dices,
  Download,
  Ellipsis,
  Eraser,
  FlipHorizontal2,
  FlipVertical2,
  Hash,
  ImagePlay,
  ImageUp,
  LayoutGrid,
  LocateFixed,
  Lock,
  LockOpen,
  Maximize,
  Minimize,
  Palette,
  PanelLeftClose,
  PanelLeftOpen,
  PanelRightClose,
  Pause,
  Pencil,
  Play,
  Plus,
  Redo2,
  Search,
  Shapes,
  Shuffle,
  Sparkles,
  Trash2,
  Undo2,
  WandSparkles,
  X,
} from "lucide-react";
import { ARCHIVE_PALETTES, type ArchivePalette } from "@/features/tools/backgrounds/color/archive-palettes";
import { ImagePaletteError, paletteFromImage } from "@/features/tools/backgrounds/color/image-palette";
import { MAX_COLOURS, MIN_COLOURS, type Swatches as SwatchSet, addColour, hexList, locksFor, removeColour, reverseColours, sameColourSet, setColour, toggleLock } from "@/features/tools/backgrounds/color/palette";
import { codeFromHash, decodeDesign, encodeDesign } from "@/features/tools/backgrounds/code/link";
import { type Credit, creditLine as lineOf, designCredits } from "@/features/tools/backgrounds/credits";
import {
  type Design,
  fromLink,
  fromPreset,
  historyReducer,
  initialHistory,
  lookPatch,
  palettePatch,
  remixDesign,
  shuffledColours,
  toggledEffects,
} from "@/features/tools/backgrounds/editor-state";
import { EFFECT_GROUPS, EFFECT_MENU, type EffectId, type EffectModule, effectById, effectTileSetting } from "@/features/tools/backgrounds/effects";
import { type Frame, MAX_RATIO, MAX_SIDE, MIN_SIDE, PLACEMENTS, RATIO_FRAMES, customFrame, customSize, frameRatio } from "@/features/tools/backgrounds/frames";
import { LOOKS, lookById } from "@/features/tools/backgrounds/looks";
import { LISTED_HOUSE_PRESETS, WORK_PRESETS, designKey, presetById, presetDesign, sameAsPreset, workPreset } from "@/features/tools/backgrounds/presets";
import { type Works, workHref } from "@/features/tools/backgrounds/presets/catalog-work";
import { sharePreview } from "@/features/tools/backgrounds/export/share-preview";
import { imageSizes } from "@/features/tools/backgrounds/export/sizes";
import { TAU, type BackgroundDesign, type StillView, lookDesign, queueStill } from "@/features/tools/backgrounds/renderer";
import { createShareLink } from "@/features/tools/shares/actions";
import type { ShareFailure } from "@/features/tools/shares/service";
import { chooseRadio, OWN_DISABLED_STATE, Group, Option, OptionGroup, Picker, Switcher, usePhone, useWide } from "../picker";
import { useToolsAccount } from "../tools-account";
import { useTouchSlider } from "../touch-slider";
import { ColourPicker } from "./colour-picker";
import { CroppedMedia } from "./cropped-media";
import { holdSaveForSignIn, readDraft, readSteps, takeHeldSave, useBrowserSaves, useFollowPointer, useLastTab, writeDraft, writeSteps, writeTab } from "./editor-storage";
import { type Placement as PromptPlace, placeForFrame } from "@/features/tools/backgrounds/export/prompt";
import { EXPORT_DEFAULT, type ExportChoice, ExportActions, ExportKinds, ExportMore, ExportOptions } from "./export-panel";
import { cssStill } from "./live-canvas";
import { Stage, type StageHandle } from "./stage";
import { useCodeExport } from "./use-code-export";
import { useExport } from "./use-export";
import { type SaveFailure, type SavedPreset, useSavedDesigns } from "./use-saved-designs";
import styles from "../tools.module.css";

type Section = "presets" | "shape" | "colours" | "effects" | "export";
// The rail: one tab per part of the design; the panel beside it shows the chosen one. From 1200px the presets
// have their own sidebar on the left, so the rail starts at Shape. Export is the last tab, kept at the rail's foot.
const SECTIONS: { id: Section; label: string; icon: LucideIcon }[] = [
  { id: "presets", label: "Presets", icon: LayoutGrid },
  { id: "shape", label: "Shape", icon: Shapes },
  { id: "colours", label: "Colours", icon: Palette },
  { id: "effects", label: "Effects", icon: WandSparkles },
  { id: "export", label: "Export", icon: Download },
];
const isSection = (value: string | null): value is Section => SECTIONS.some((s) => s.id === value);

// Effect tiles all show one sample (Drift, at the loop's 0.6) so they're easy to compare, each with only its effect,
// turned up where a small picture wouldn't show it; texture effects are magnified (as on the effects sheet).
const EFFECT_SAMPLE = lookDesign(lookById("drift"), 0);
const EFFECT_TILE_PHASE = 0.6;
const effectTile = (effect: EffectModule): BackgroundDesign => ({ ...EFFECT_SAMPLE, effects: [effectTileSetting(effect, EFFECT_SAMPLE.colours)] });
const effectView = (effect: EffectModule): StillView => ({ scale: 3, loupe: effect.loupe });
const EFFECTS_BY_GROUP = EFFECT_GROUPS.map((group) => ({ group, effects: EFFECT_MENU.map((id) => effectById(id)!).filter((e) => e.group === group) }));

const FRAMES: [Frame, string, string][] = [
  ["fill", "Fill", "Any size"], ["16:9", "16:9", "Video, slides"], ["4:3", "4:3", "Slides"], ["1:1", "1:1", "Square post"], ["4:5", "4:5", "Portrait post"], ["9:16", "9:16", "Story, phone"],
];
const PLACEMENT_MENU: [Frame, string, string][] = [
  ["hero", "Website hero", "With a headline"], ["card", "Card", "A payment card"], ["phone", "Phone", "Lock screen"], ["xhead", "X header", "With the avatar"], ["signin", "Sign-in page", "Behind a login"], ["desktop", "Desktop", "With a dock"],
];
const GLYPH: Partial<Record<Frame, [number, number]>> = {
  fill: [18, 13], "16:9": [22, 12.5], "4:3": [18, 13.5], "1:1": [14, 14], "4:5": [12, 15], "9:16": [9, 16],
  hero: [22, 13], card: [20, 13], phone: [9, 16], xhead: [24, 9], signin: [21, 13], desktop: [21, 13],
};
const NAMED_FRAMES: readonly string[] = [...RATIO_FRAMES, ...PLACEMENTS];

/** A small outline in the frame's proportions; placements add a hint of what sits on them. */
function FrameGlyph({ frame }: { frame: Frame }) {
  let size = GLYPH[frame];
  if (!size) {
    const r = frameRatio(frame) ?? 1;
    size = r >= 22 / 16 ? [22, Math.max(6, 22 / r)] : [Math.max(6, 16 * r), 16];
  }
  return <i className={styles.glyph} data-frame={frame} style={{ width: size[0], height: size[1] }} aria-hidden="true" />;
}

/**
 * Arrow keys move the checked frame's focus through the whole menu, top to bottom then the next column; Home and
 * End go to its first and last rows.
 */
function moveRadio(event: ReactKeyboardEvent<HTMLElement>) {
  const radios = [...event.currentTarget.querySelectorAll<HTMLElement>('[role="radio"]')];
  const index = radios.indexOf(document.activeElement as HTMLElement);
  if (index < 0) return;
  const step = { ArrowDown: 1, ArrowRight: 6, ArrowUp: -1, ArrowLeft: -6, Home: -radios.length, End: radios.length }[event.key];
  if (!step) return;
  event.preventDefault();
  const next = radios[Math.max(0, Math.min(radios.length - 1, index + step))];
  radios.forEach((r) => (r.tabIndex = r === next ? 0 : -1));
  next.focus();
}

function frameName(frame: Frame) {
  const named = [...FRAMES, ...PLACEMENT_MENU].find(([f]) => f === frame)?.[1];
  if (named) return named;
  const size = customSize(frame);
  return size ? `${size[0]} × ${size[1]}` : "Fill";
}

/**
 * A custom size from what was typed: each side brought into 64–8192 and the shape to 8:1 at most; null for an empty
 * or zero side, which is marked rather than guessed.
 */
function customFrom(w: string, h: string): Frame | null {
  if (!Number(w) || !Number(h)) return null;
  let width = Math.max(MIN_SIDE, Math.min(MAX_SIDE, Number(w)));
  let height = Math.max(MIN_SIDE, Math.min(MAX_SIDE, Number(h)));
  if (width > MAX_RATIO * height) height = Math.ceil(width / MAX_RATIO);
  if (height > MAX_RATIO * width) width = Math.ceil(height / MAX_RATIO);
  return customFrame(width, height);
}

/** A preset's name: Inspora's own, or the title of the work it was made after (from the catalog). */
function presetLabel(id: string | null, works: Works): string | null {
  const preset = presetById(id);
  if (!preset) return null;
  return preset.kind === "house" ? preset.name : (works[preset.post]?.title ?? "a work on Inspora");
}

// Searching the presets matches every word typed, ignoring case and accents, against a preset's name, its shape,
// its group and (for one made after a work) the work's creator.
const fold = (text: string) => text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
/** The words of a search, folded. */
const searchWords = (query: string) => fold(query).split(/\s+/).filter(Boolean);
/** Where a group's one tab stop goes: its chosen item, else its first. */
function firstFocusable<T>(items: readonly T[], selected: (item: T) => boolean) {
  const i = items.findIndex(selected);
  return i < 0 ? 0 : i;
}
const shapeName = (id: string) => lookById(id).name;
type PresetItem = { slug: string; title: string; by?: string; find: string };
/** Inspora's listed presets in their groups, then the ones after works that are public now (the catalog says). */
function presetGroupsFor(works: Works): { label: string; items: PresetItem[] }[] {
  return [
    ...(["Studio", "Grain", "Bold"] as const).map((group) => ({
      label: `Inspora · ${group}`,
      items: LISTED_HOUSE_PRESETS.filter((p) => p.group === group).map((p) => ({ slug: p.id, title: p.name, find: fold(`${p.name} ${shapeName(p.design.look)} ${group}`) })),
    })),
    {
      label: "After works on Inspora",
      items: WORK_PRESETS.flatMap((p) => {
        const work = works[p.post];
        if (!work) return [];
        const { name, username } = work.creator;
        return [{ slug: p.id, title: work.title, by: name, find: fold(`${work.title} ${name} ${username} ${shapeName(p.design.look)}`) }];
      }),
    },
  ];
}

/** No visible scrollbar in a panel: a soft fade at the top or bottom says there is more to scroll to. */
function scrollFade(node: HTMLElement | null) {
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
  mutations.observe(node, { childList: true, subtree: true, attributes: true, attributeFilter: ["hidden"] });
  node.addEventListener("scroll", update, { passive: true });
  return () => {
    resize.disconnect();
    mutations.disconnect();
    node.removeEventListener("scroll", update);
  };
}

/** A saved design is named after its preset while it keeps the preset's shape, else after its shape: "Aurora", "Aurora 2". */
function savedName(design: Design, saved: SavedPreset[], works: Works) {
  const preset = presetById(design.origin.preset);
  const base = preset && preset.design.look === design.look && (preset.kind === "house" || works[preset.post]) ? (presetLabel(preset.id, works) ?? shapeName(design.look)) : shapeName(design.look);
  const taken = new Set(saved.map((p) => p.name));
  let name = base;
  for (let n = 2; taken.has(name); n++) name = `${base} ${n}`;
  return name;
}
/** After a saved preset goes or comes back: focus its tile (or a neighbour's) once drawn and on screen, else `fallback`. */
function focusSaved(key: string | undefined, fallback: () => HTMLElement | null) {
  requestAnimationFrame(() => {
    const tile = key ? document.querySelector<HTMLElement>(`[data-saved-tile="${key}"]`) : null;
    (tile?.offsetParent ? tile : fallback())?.focus();
  });
}

/** Why a change to the saved presets didn't go through. */
function savedFailureText(failure: SaveFailure, doing: string): string {
  if (failure === "full") return "Your account holds as many saved designs as it can. Remove some to save more.";
  if (failure === "signed-out") return "Sign in again to keep saving designs.";
  return `Couldn’t ${doing} just now. Try again.`;
}

/** Why Copy link gave the long link instead of a short one. */
function shortLinkFailureText(failure: ShareFailure): string {
  if (failure === "limited") return "Short links are paused on this account for a while, so the long link is copied.";
  if (failure === "taken-down") return "This design can’t have a short link, so the long link is copied.";
  if (failure === "signed-out") return "Sign in again for a short link. The long link is copied.";
  return "Couldn’t make a short link just now, so the long link is copied.";
}

/** A name as typed for a saved preset: one line, at most 60 characters (the server cleans it again). */
const typedName = (value: string) => [...value.normalize("NFC").replace(/\s+/g, " ").trim()].slice(0, 60).join("").trim();

/** The presets' search field; Escape clears it, and "/" anywhere else brings the focus here. */
function SearchField({ value, onChange, inputRef, placeholder }: { value: string; onChange: (value: string) => void; inputRef: RefObject<HTMLInputElement | null>; placeholder: string }) {
  return (
    <div className={styles.search}>
      <Search size={15} strokeWidth={1.75} aria-hidden="true" />
      <input
        ref={inputRef}
        type="search"
        value={value}
        placeholder={placeholder}
        aria-label="Search presets"
        aria-keyshortcuts="/"
        autoComplete="off"
        spellCheck={false}
        enterKeyHint="search"
        onChange={(event) => onChange(event.target.value)}
        onKeyDown={(event) => {
          if (event.key !== "Escape" || !value) return;
          event.preventDefault();
          onChange("");
        }}
      />
      {value ? (
        <button type="button" aria-label="Clear search" onClick={() => { onChange(""); inputRef.current?.focus(); }}>
          <X size={14} strokeWidth={2} aria-hidden="true" />
        </button>
      ) : null}
    </div>
  );
}

/**
 * A labelled range with its value beside it. `name` is what assistive tech calls it, when the label alone isn't
 * enough ("Grain strength" for an effect's "Strength"); the readout stays out of it, as the range says its value.
 */
function Slider({ label, name, value, min = 0, max = 1, step = 0.01, onLive, onCommit }: { label: string; name?: string; value: number; min?: number; max?: number; step?: number; onLive: (v: number) => void; onCommit: () => void }) {
  // The track fills up to the thumb.
  const fill = { ["--fill" as string]: `${(((value - min) / (max - min)) * 100).toFixed(1)}%` } as CSSProperties;
  const touch = useTouchSlider({ value, min, max, step, onLive, onCommit });
  return (
    <label className={styles.slider} {...touch}>
      <span className={styles.sliderLabel}>{label}</span>
      <input type="range" aria-label={name ?? label} min={min} max={max} step={step} value={value} style={fill} onChange={(e) => onLive(Number(e.target.value))} onPointerUp={onCommit} onPointerCancel={onCommit} onKeyUp={onCommit} onBlur={onCommit} />
      <output aria-hidden="true">{value.toFixed(2)}</output>
    </label>
  );
}

function Swatches({ colours, small }: { colours: readonly string[]; small?: boolean }) {
  return (
    <span className={styles.miniSwatches} data-small={small || undefined} aria-label={`Colours ${colours.join(", ")}`}>
      {colours.map((c, i) => <i key={i} style={{ background: c }} />)}
    </span>
  );
}

const stillKey = (d: BackgroundDesign) => JSON.stringify([d.look, d.colours, d.size, d.warp, d.extra, d.seed, d.centre, d.mirror, d.effects]);

/**
 * A still of a design for a tile, drawn by the renderer at the screen's sharpness; the palette in CSS shows until
 * (or unless) it is drawn. It is drawn again only when what it shows changes.
 */
function Still({ design, className, width, height, phase = 0, view }: { design: BackgroundDesign; className?: string; width: number; height: number; phase?: number; view?: StillView }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const latest = useRef(design);
  const key = `${stillKey(design)}|${phase}|${view?.scale ?? 1}|${view?.loupe ? 1 : 0}`;
  useEffect(() => {
    latest.current = design;
  });
  useEffect(() => {
    const node = canvas.current;
    if (!node) return;
    const dpr = Math.min(2, Math.max(1, window.devicePixelRatio || 1));
    const w = Math.round(width * dpr);
    const h = Math.round(height * dpr);
    if (node.width !== w || node.height !== h) Object.assign(node, { width: w, height: h });
    queueStill(latest.current, node, phase, view ?? {});
    // the key holds everything the still shows
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, width, height]);
  return <canvas ref={canvas} width={width} height={height} className={className} style={cssStill(design.colours)} aria-hidden="true" />;
}

const IMAGE_TROUBLE: Record<ImagePaletteError["reason"], string> = {
  "not-an-image": "That file isn't an image.",
  unreadable: "That image couldn't be read.",
  empty: "That image has no colours to take (it's all transparent).",
};

const REDUCED = "(prefers-reduced-motion: reduce)";
function subscribeReducedMotion(notify: () => void) {
  const query = window.matchMedia(REDUCED);
  query.addEventListener("change", notify);
  return () => query.removeEventListener("change", notify);
}

const unchanging = () => () => {};
// Shortcut hints name the keys of the keyboard in use.
const isApple = () => /Mac|iPhone|iPad|iPod/.test(navigator.platform || navigator.userAgent);

// Full screen: Safari on iPad still uses the prefixed names; iPhone has none for a page element, so the button hides.
type FullscreenDocument = Document & { webkitFullscreenEnabled?: boolean; webkitFullscreenElement?: Element | null; webkitExitFullscreen?: () => void };
type FullscreenTarget = HTMLElement & { webkitRequestFullscreen?: () => void };
const fullscreenNode = () => document.fullscreenElement ?? (document as FullscreenDocument).webkitFullscreenElement ?? null;
const canGoFullscreen = () => Boolean(document.fullscreenEnabled || (document as FullscreenDocument).webkitFullscreenEnabled);

/** A one-off turn of a button's icon, so a press feels answered (skipped with reduced motion). */
function turnIcon(event: ReactMouseEvent<HTMLElement>, degrees: number) {
  if (window.matchMedia(REDUCED).matches) return;
  event.currentTarget.querySelector("svg")?.animate([{ transform: "rotate(0deg)" }, { transform: `rotate(${degrees}deg)` }], { duration: 620, easing: "cubic-bezier(0.22, 1, 0.36, 1)" });
}

/** The address without its hash, keeping Next's own history state. */
/** The editor's own address; a short link (/s/<id>) is the editor too, opened on that link's design. */
const TOOL_PATH = "/tools/backgrounds";

/** The address goes back to the editor's own, with no design in it (a link's #code or a short link's /s/<id>). */
function clearAddressDesign() {
  const { pathname, search, hash } = window.location;
  if (pathname === TOOL_PATH && !hash) return;
  window.history.replaceState(window.history.state, "", TOOL_PATH + search);
}

/** A design being tried by hovering over a choice; clicking keeps it. */
type Trial = { name: string; design: Design };
/** A short message at the foot of the screen, sometimes with Undo. */
type Toast = { text: string; undo?: () => void };

/** Copy link waits this long for a short link, then copies the long one. */
const SHORT_LINK_WAIT_MS = 5000;
/** A second Remove in an effect's row this soon after one is ignored. */
const REMOVE_AGAIN_MS = 450;
/** A toast stays at least this long, and longer for longer words: about the time it takes to read them. */
const toastMs = (toast: Toast) => Math.max(toast.undo ? 5000 : 2600, 1800 + 55 * toast.text.length);

/** Hovering tries a choice after this long; once trying, the next one at once. Leaving ends the try after a beat. */
const TRY_AFTER_MS = 120;
const TRY_END_MS = 80;

/** A short link the page opened: its id and design code, or "missing" (an unknown or taken-down link). */
export type OpenedShare = { id: string; code: string } | "missing";

function sharedDesign(share: OpenedShare | undefined): Design | undefined {
  const link = share && share !== "missing" ? decodeDesign(share.code) : null;
  return link ? fromLink(link) : undefined;
}

export function BackgroundsEditor({ works, share }: { works: Works; share?: OpenedShare }) {
  // A short link's design is known on the server, so the page renders it from the start.
  const [steps, dispatch] = useReducer(historyReducer, share, (opened) => initialHistory(sharedDesign(opened)));
  const design = steps.present;
  // The design as last shown, for the tiles' handlers, which need it only when they run: the grids of tiles then
  // stay put while the centre or a slider moves (the stage alone draws each step of a drag).
  const latest = useRef(design);
  useLayoutEffect(() => {
    latest.current = design;
  });
  const phone = usePhone();
  const wide = useWide();
  const apple = useSyncExternalStore(unchanging, isApple, () => true);
  const fullscreenable = useSyncExternalStore(unchanging, canGoFullscreen, () => false);
  const tabs = wide ? SECTIONS.filter((s) => s.id !== "presets") : SECTIONS;
  const [chosen, setSection] = useState<Section | null>(null);
  const lastTab = useLastTab();
  // The tab chosen, else the one last open in this browser, else the rail's first (Shape once the presets have
  // their own sidebar).
  const section: Section = [chosen, lastTab].find((id): id is Section => isSection(id) && tabs.some((s) => s.id === id)) ?? tabs[0].id;
  // The rail's chip stays on the last part of the design you edited while Export is open (Export has its own chip).
  const [lastEdited, setLastEdited] = useState<Section | null>(null);
  const designTabs = tabs.filter((s) => s.id !== "export");
  const chipTab = section !== "export" ? section : lastEdited && designTabs.some((s) => s.id === lastEdited) ? lastEdited : designTabs[0].id;
  const [panelOpen, setPanelOpen] = useState(true); // desktop: the active tab, clicked again, hides the panel
  const [libraryOpen, setLibraryOpen] = useState(true); // wide screens: the presets sidebar can be hidden too
  const [query, setQuery] = useState("");
  const [frameOpen, setFrameOpen] = useState(false);
  const [shapeOpen, setShapeOpen] = useState(false);
  const reducedMotion = useSyncExternalStore(subscribeReducedMotion, () => window.matchMedia(REDUCED).matches, () => false);
  const [playChoice, setPlaying] = useState<boolean | null>(null);
  const playing = playChoice ?? !reducedMotion; // reduced motion starts paused
  const [fullscreen, setFullscreen] = useState(false);
  const [idle, setIdle] = useState(false); // full screen: the controls and pointer hide when the mouse rests
  const [trial, setTrial] = useState<Trial | null>(null);
  const [exportPicked, setExportPicked] = useState<ExportChoice>(EXPORT_DEFAULT);
  // The prompt's place follows the frame (a hero, card or sign-in frame's own, else a section) until another is
  // picked; the pick holds while the frame stays.
  const [placePicked, setPlacePicked] = useState<{ where: PromptPlace; frame: Frame } | null>(null);
  const exportChoice = useMemo(
    () => ({ ...exportPicked, where: placePicked?.frame === design.frame ? placePicked.where : placeForFrame(design.frame) }),
    [exportPicked, placePicked, design.frame],
  );
  const setExportChoice = (next: ExportChoice) => {
    if (next.where !== exportChoice.where) setPlacePicked({ where: next.where, frame: design.frame });
    setExportPicked(next);
  };
  const stageHandle = useRef<StageHandle>(null);
  // The stage's shape on screen: what a Fill export comes out at.
  const [stageRatio, setStageRatio] = useState(16 / 9);
  const [presetsView, setPresetsView] = useState<"inspora" | "saved">("inspora");
  const [viewOriginal, setViewOriginal] = useState(false);
  const [activeColour, setActiveColour] = useState<number | null>(null);
  // The colours as hex codes, to type or paste a palette: shown or not, and the words typed while it has the focus.
  const [hexOpen, setHexOpen] = useState(false);
  const [hexTyped, setHexTyped] = useState<string | null>(null);
  const [openEffect, setOpenEffect] = useState<string | null>(null);
  const [followPointer, setFollowPointer] = useFollowPointer();
  // After a shape is picked, its own colours are offered while yours differ (a preset or palette ends the offer).
  const [offerFor, setOfferFor] = useState<string | null>(null);
  // The toast keeps its words while it fades out; `toastShown` says whether it's up.
  const [toast, setToast] = useState<Toast | null>(null);
  const [toastShown, setToastShown] = useState(false);
  const [custom, setCustom] = useState({ w: "1600", h: "900" });
  const [customInvalid, setCustomInvalid] = useState(false);
  const imageInput = useRef<HTMLInputElement>(null);
  const swatchRow = useRef<HTMLDivElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const libraryTrigger = useRef<HTMLButtonElement>(null);
  const frameTrigger = useRef<HTMLButtonElement>(null);
  const shapeTrigger = useRef<HTMLButtonElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const saveButton = useRef<HTMLButtonElement>(null);
  const toastRef = useRef<HTMLDivElement>(null);
  // The panel's scrolling part: its fades, and held so a newly chosen tab can start at its top.
  const panelScroll = useRef<HTMLDivElement | null>(null);
  const panelSections = useCallback((node: HTMLDivElement | null) => {
    panelScroll.current = node;
    const stop = scrollFade(node);
    return () => {
      panelScroll.current = null;
      stop?.();
    };
  }, []);
  const trialTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const trying = useRef(false);
  const idleTimer = useRef<ReturnType<typeof setTimeout>>(undefined);

  // Hovering a choice tries it on the stage after a beat (so sweeping across tiles doesn't flicker); while trying,
  // the next one shows at once.
  const tryOn = useCallback((name: string, next: Design) => {
    clearTimeout(trialTimer.current);
    trialTimer.current = setTimeout(() => {
      trying.current = true;
      setTrial({ name, design: next });
    }, trying.current ? 0 : TRY_AFTER_MS);
  }, []);
  const endTrial = useCallback(() => {
    clearTimeout(trialTimer.current);
    trying.current = false;
    setTrial(null);
  }, []);
  // The pointer left a group of choices: the try ends after a beat, unless it comes onto another choice first.
  const leaveTrial = useCallback(() => {
    clearTimeout(trialTimer.current);
    trialTimer.current = setTimeout(() => {
      trying.current = false;
      setTrial(null);
    }, TRY_END_MS);
  }, []);
  const edit = useCallback((patch: Partial<Design>, live?: boolean) => {
    endTrial();
    dispatch({ type: "edit", patch, live });
  }, [endTrial]);
  const commit = useCallback(() => dispatch({ type: "commit" }), []);
  const step = useCallback((type: "undo" | "redo") => {
    endTrial();
    dispatch({ type });
  }, [endTrial]);
  const showToast = useCallback((next: Toast) => {
    setToast(next);
    setToastShown(true);
  }, []);
  const say = useCallback((text: string) => showToast({ text }), [showToast]);
  // Saved presets live in the account: signed out, the Saved view offers sign-in instead.
  const account = useToolsAccount();
  const { items: saved, status: savedStatus, save: keepSaved, remove: dropSaved, rename: renameSaved, retry: retrySaved } = useSavedDesigns(account, (count) =>
    say(count === 1 ? "Moved the design saved in this browser into your account." : `Moved ${count} designs saved in this browser into your account.`),
  );
  const browserSaves = useBrowserSaves();
  const [renaming, setRenaming] = useState<string | null>(null);
  const [linkBusy, setLinkBusy] = useState(false);
  // Short links made in this visit, by design code: copying the same design again gives the same link at once.
  const [shortLinks] = useState(() => new Map<string, string>(share && share !== "missing" ? [[share.code, `${TOOL_PATH}/s/${share.id}`]] : []));
  const closeFrame = useCallback(() => setFrameOpen(false), []);
  const closeShape = useCallback(() => {
    setShapeOpen(false);
    endTrial();
  }, [endTrial]);
  const togglePlay = useCallback(() => setPlaying((choice) => !(choice ?? !window.matchMedia(REDUCED).matches)), []);

  useEffect(() => {
    if (!toast || !toastShown) return;
    // A toast you can undo from stays long enough to reach it; a long one, long enough to read.
    const t = setTimeout(() => setToastShown(false), toastMs(toast));
    return () => clearTimeout(t);
  }, [toast, toastShown]);

  // ---- links, the draft and the last tab ----
  // A link (#<code>) opens its design; without one the editor opens where it was left (the draft this browser
  // keeps). The address keeps a link's code until the design changes, then drops it. A link pasted into the open
  // tab (or reached again while Next keeps this page) applies as a step you can undo. A code that can't be read
  // leaves Folio on a first open and the design as it was later, with a message either way.
  const opened = useRef(false);
  // The code the address holds, the code of its design as opened, and whether the stage has shown that design yet.
  const linkCode = useRef<string | null>(null);
  const link = useRef<{ code: string; seen: boolean } | null>(null);
  const applyLink = useEffectEvent((code: string, first: boolean) => {
    const decoded = decodeDesign(code);
    if (!decoded) {
      clearAddressDesign();
      linkCode.current = null;
      link.current = null;
      say(first ? "That link’s design couldn’t be read, so Folio is open instead." : "That link’s design couldn’t be read. Your design is as it was.");
      return;
    }
    endTrial();
    setActiveColour(null);
    setOfferFor(null);
    setViewOriginal(false);
    const next = fromLink(decoded);
    if (first) dispatch({ type: "load", design: next });
    else {
      dispatch({ type: "edit", patch: next });
      say("Opened the design from the link.");
    }
    linkCode.current = code;
    link.current = { code: encodeDesign(next), seen: false };
  });
  // The first showing: a short link's design is on the stage already (the address drops it once the design changes);
  // an unknown or taken-down short link opens Folio, with a message; else a link's #code, or else the draft.
  const openFirst = useEffectEvent((code: string | null) => {
    // Someone's link, opened from outside the site (not a reload): the design is theirs to start from.
    const welcome = () => {
      const visit = performance.getEntriesByType("navigation")[0] as PerformanceNavigationTiming | undefined;
      if (visit?.type !== "reload" && !document.referrer.startsWith(window.location.origin)) say("Shared with you. Make it yours.");
    };
    const shared = sharedDesign(share);
    if (shared) {
      link.current = { code: encodeDesign(shared), seen: false };
      welcome();
    } else if (share === "missing") {
      clearAddressDesign();
      say("That link’s design isn’t available any more, so Folio is open instead.");
    } else if (code) {
      applyLink(code, true);
      if (link.current) welcome();
    } else {
      // the draft, with the steps around it when this tab was reloaded
      const draft = readDraft();
      const kept = draft && readSteps(draft);
      if (kept) dispatch({ type: "resume", ...kept });
      else if (draft) dispatch({ type: "load", design: draft });
    }
  });
  useEffect(() => {
    const fromAddress = () => codeFromHash(window.location.hash);
    const code = fromAddress();
    if (!opened.current) {
      opened.current = true;
      // The address and the draft exist only in the browser: the server renders Folio (or a short link's design),
      // and the design they hold loads once mounted (before the stage's first frame), as a reducer can't start
      // from them without a hydration mismatch.
      openFirst(code);
    } else if (code && code !== linkCode.current) {
      applyLink(code, false); // shown again (Next keeps this page) with another link
    }
    const onHashChange = () => {
      const next = fromAddress();
      if (next && next !== linkCode.current) applyLink(next, false);
    };
    window.addEventListener("hashchange", onHashChange);
    return () => window.removeEventListener("hashchange", onHashChange);
  }, []);
  // The address drops the link's code once the design, having been the link's, changes.
  useEffect(() => {
    if (!opened.current) return;
    const shown = link.current;
    if (shown) {
      const same = encodeDesign(design) === shown.code;
      if (same) shown.seen = true;
      else if (shown.seen) {
        link.current = null;
        linkCode.current = null;
        clearAddressDesign();
      }
    }
  }, [design]);
  // The draft and this tab's steps follow the history a moment after it settles, and at once when the page goes
  // (closed, reloaded, hidden or left), so the last edit is never lost.
  const unwritten = useRef<(() => void) | null>(null);
  useEffect(() => {
    if (!opened.current) return;
    unwritten.current = () => {
      unwritten.current = null;
      writeDraft(steps.present);
      writeSteps(steps);
    };
    const t = setTimeout(() => unwritten.current?.(), 300);
    return () => clearTimeout(t);
  }, [steps]);
  useEffect(() => {
    const flush = () => unwritten.current?.();
    const onVisibility = () => document.visibilityState === "hidden" && flush();
    window.addEventListener("pagehide", flush);
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      window.removeEventListener("pagehide", flush);
      document.removeEventListener("visibilitychange", onVisibility);
      flush();
    };
  }, []);

  // Save keeps the design under the presets sidebar's "Saved" tab; the bookmark fills while what's on the stage is
  // saved, and pressing it then takes it out again (with Undo), as saving a post does on Inspora.
  const savedMatch = useMemo(() => {
    const key = designKey(design);
    return saved.find((p) => designKey(p.design) === key);
  }, [design, saved]);
  const saveDesign = useCallback(() => {
    if (savedMatch) return say(`Already saved as “${savedMatch.name}”`);
    if (!account.userId) {
      // Signed out: sign in over the page, then the design is saved on coming back (held for this tab, and the draft).
      if (!account.loaded) return say("Checking your sign-in. Try again in a moment.");
      if (!account.signIn) return say("Saving designs needs an Inspora sign-in, which this site doesn’t have.");
      holdSaveForSignIn(design);
      writeDraft(design);
      account.signIn();
      return;
    }
    const name = savedName(design, saved, works);
    say(`Saved as “${name}”`);
    void keepSaved(name, design).then((failure) => failure && say(savedFailureText(failure, `save “${name}”`)));
  }, [account, design, keepSaved, saved, savedMatch, say, works]);
  // A design held for saving while its owner signed in is saved once their saved presets have loaded.
  const saveHeld = useEffectEvent(() => {
    const held = takeHeldSave();
    if (!held) return;
    const key = designKey(held);
    const already = saved.find((p) => designKey(p.design) === key);
    if (already) return say(`Already saved as “${already.name}”`);
    const name = savedName(held, saved, works);
    say(`Saved as “${name}”`);
    void keepSaved(name, held).then((failure) => failure && say(savedFailureText(failure, `save “${name}”`)));
  });
  useEffect(() => {
    // The held design waits in this tab's storage, outside React; it's taken once the account's list is here.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (account.userId && savedStatus === "ready") saveHeld();
  }, [account.userId, savedStatus]);
  const removeSaved = useCallback((item: SavedPreset) => {
    if (!item.id) return say(`Still saving “${item.name}”. Try again in a moment.`);
    const at = Math.max(0, saved.findIndex((p) => p.key === item.key));
    void dropSaved(item).then((failure) => failure && failure !== "missing" && say(savedFailureText(failure, `remove “${item.name}”`)));
    showToast({
      text: `Removed “${item.name}”`,
      undo: () => {
        const fromToast = toastRef.current?.contains(document.activeElement) ?? false;
        void keepSaved(item.name, item.design, { preset: item, at }).then((failure) => failure && say(savedFailureText(failure, `restore “${item.name}”`)));
        showToast({ text: `Restored “${item.name}”` });
        // Undo goes with the toast, so its focus moves to the restored preset (or back to the bookmark).
        if (fromToast) focusSaved(item.key, () => saveButton.current);
      },
    });
  }, [dropSaved, keepSaved, saved, say, showToast]);
  const finishRename = (item: SavedPreset, typed: string | null) => {
    setRenaming(null);
    focusSaved(item.key, () => document.getElementById("presets-view-saved"));
    const name = typed === null ? "" : typedName(typed);
    if (!name || name === item.name) return;
    void renameSaved(item, name).then((failure) => failure && say(savedFailureText(failure, `rename “${item.name}”`)));
  };

  // Copy link. Signed in: a short link (/s/<id>) whose preview shows the design on X, WhatsApp and Slack, made on the
  // server from a picture drawn here; while it's made the clipboard waits (Safari copies only straight from the
  // click), and if it can't be made the long link goes in its place. Signed out: the long link (#<code>), which
  // opens this design for anyone. Where the clipboard is refused, the link goes in the address bar to copy from there.
  const copyLink = useCallback(async () => {
    if (linkBusy) return;
    const code = encodeDesign(design);
    const longPath = `${TOOL_PATH}#${code}`;
    const known = shortLinks.get(code);
    const making: Promise<{ path: string; failure: ShareFailure | null }> =
      !account.userId || known
        ? Promise.resolve({ path: known ?? longPath, failure: null })
        : Promise.race([(async () => {
            try {
              const form = new FormData();
              form.set("tool", "backgrounds");
              form.set("code", code);
              form.set("image", await sharePreview(design), "preview.jpg");
              const made = await createShareLink(form);
              if (!made.ok) return { path: longPath, failure: made.reason };
              shortLinks.set(code, made.path);
              return { path: made.path, failure: null };
            } catch {
              return { path: longPath, failure: "unavailable" as const };
            }
          })(),
          // a slow server: the long link now (a short one made meanwhile is there for the next copy)
          new Promise<{ path: string; failure: ShareFailure }>((done) => setTimeout(() => done({ path: longPath, failure: "unavailable" }), SHORT_LINK_WAIT_MS)),
        ]);
    const short = Boolean(account.userId);
    if (short && !known) setLinkBusy(true);
    let copied = false;
    try {
      const text = making.then(({ path }) => new Blob([window.location.origin + path], { type: "text/plain" }));
      if (typeof ClipboardItem !== "undefined" && navigator.clipboard?.write) await navigator.clipboard.write([new ClipboardItem({ "text/plain": text })]);
      else await navigator.clipboard.writeText(await text.then((blob) => blob.text()));
      copied = true;
    } catch {
      copied = false;
    }
    const { path, failure } = await making;
    setLinkBusy(false);
    if (copied) return say(failure ? shortLinkFailureText(failure) : short ? "Link copied. Its preview shows this design." : "Link copied. It opens this design for anyone.");
    // The address holds the link until the design changes.
    window.history.replaceState(window.history.state, "", path);
    linkCode.current = path.includes("#") ? code : null;
    link.current = { code, seen: true };
    say("Couldn’t copy here, so the link is in the address bar.");
  }, [account.userId, design, linkBusy, say, shortLinks]);

  // Full screen shows the stage alone; its controls fade when the mouse rests and come back when it moves.
  const wake = useCallback(() => {
    setIdle(false);
    clearTimeout(idleTimer.current);
    idleTimer.current = setTimeout(() => setIdle(true), 2400);
  }, []);
  useEffect(() => {
    const onChange = () => {
      const on = stageRef.current !== null && fullscreenNode() === stageRef.current;
      setFullscreen(on);
      if (on) wake();
    };
    document.addEventListener("fullscreenchange", onChange);
    document.addEventListener("webkitfullscreenchange", onChange);
    return () => {
      document.removeEventListener("fullscreenchange", onChange);
      document.removeEventListener("webkitfullscreenchange", onChange);
      clearTimeout(idleTimer.current);
    };
  }, [wake]);
  const toggleFullscreen = useCallback(() => {
    const node = stageRef.current as FullscreenTarget | null;
    if (!node) return;
    if (fullscreenNode()) {
      if (document.exitFullscreen) void document.exitFullscreen();
      else (document as FullscreenDocument).webkitExitFullscreen?.();
    } else if (node.requestFullscreen) {
      node.requestFullscreen().catch(() => say("Full screen isn't available here."));
    } else {
      node.webkitRequestFullscreen?.();
    }
  }, [say]);

  const shuffle = useCallback(() => {
    edit(shuffledColours(design));
    setActiveColour(null);
  }, [design, edit]);

  // The works credited come from the catalog: a preset or palette whose work isn't public isn't offered.
  const presetGroupsAll = useMemo(() => presetGroupsFor(works), [works]);
  const presetCount = presetGroupsAll.reduce((n, g) => n + g.items.length, 0);
  const palettes = useMemo(() => ARCHIVE_PALETTES.filter((p) => works[p.post]), [works]);
  const credits = useMemo(() => designCredits(design, design.origin, works), [design, works]);
  const look = lookById(design.look);
  const startedFrom = presetById(design.origin.preset);
  const edited = !startedFrom || !sameAsPreset(design, startedFrom);
  const creditLine = lineOf(credits);
  const stagePhase = useCallback(() => stageHandle.current?.phase() ?? 0, []);
  const exporter = useExport({ design, choice: exportChoice, credits, open: section === "export", phase: stagePhase, stageRatio, say });
  // Code and prompts start where the stage is paused (what a reduced-motion visitor sees); while it plays, at the
  // loop's start.
  const codeStart = useCallback(() => (playing ? 0 : stagePhase() / TAU), [playing, stagePhase]);
  const codeExporter = useCodeExport({
    design,
    credits,
    choice: exportChoice,
    open: section === "export" && (exportChoice.kind === "code" || exportChoice.kind === "prompt"),
    start: codeStart,
    follow: followPointer ? 1 : 0,
    say,
  });
  // "View original" while the design is still after a work: its clip or picture, zoomed to the matched crop.
  const after = workPreset(design.origin.preset);
  const originalCredit = after && credits.find((c) => c.post === after.post && (c.kind === "After" || c.kind === "Started from"));
  const work = originalCredit ? works[originalCredit.post] : undefined;
  const original = work?.media ?? undefined;
  const originalThumb = original?.poster ?? (original?.type === "image" ? original.src : undefined);
  const shapeCredit: Credit | undefined = credits.find((c) => c.kind === "Shape after");
  // Where a double tap (or Reset centre) puts the centre: the preset's own, turned as the mirror turns the picture.
  const home: [number, number] = startedFrom
    ? [(design.mirror[0] ? -1 : 1) * startedFrom.design.centre[0] + 0, (design.mirror[1] ? -1 : 1) * startedFrom.design.centre[1] + 0]
    : [0, 0];
  const atHome = design.centre[0] === home[0] && design.centre[1] === home[1];

  // When a creator's work comes into the design (by Remix, a preset, a palette, a shape or undo), the stage credits
  // it for a few seconds, then the note fades; the tiles, the Shape note and every export keep the credit. A credit
  // that only changes kind ("After" to "Started from") or drops away doesn't bring the note back.
  const [creditSeen, setCreditSeen] = useState({ line: "", slugs: [] as string[] });
  const [creditNote, setCreditNote] = useState({ text: "", shown: false });
  if (creditLine !== creditSeen.line) {
    const arrived = credits.some((c) => !creditSeen.slugs.includes(c.post));
    setCreditSeen({ line: creditLine, slugs: credits.map((c) => c.post) });
    setCreditNote((note) => (arrived ? { text: creditLine, shown: true } : !creditLine ? { ...note, shown: false } : note.shown ? { ...note, text: creditLine } : note));
  }
  useEffect(() => {
    if (!creditNote.shown) return;
    // Long enough to read: three seconds and a little more for each letter, seven at most.
    const t = setTimeout(() => setCreditNote((note) => ({ ...note, shown: false })), Math.min(7000, 3000 + creditNote.text.length * 40));
    return () => clearTimeout(t);
  }, [creditNote]);
  const originalButton = useRef<HTMLButtonElement>(null);
  const backButton = useRef<HTMLButtonElement>(null);
  // The original takes the stage in place of its controls, so the focus goes with it, there and back.
  const showOriginal = (on: boolean) => {
    setViewOriginal(on);
    if (on) setCreditNote((note) => ({ ...note, shown: false }));
    requestAnimationFrame(() => (on ? backButton : originalButton).current?.focus());
  };

  const choosePreset = useCallback((slug: string) => {
    const preset = presetById(slug);
    if (!preset) return;
    edit(fromPreset(preset, latest.current.frame));
    setViewOriginal(false);
    setActiveColour(null);
    setOfferFor(null);
  }, [edit]);
  // A picture's colours (From image, or an image dropped on the stage), read here: the picture is never uploaded.
  const coloursFromImage = useCallback(async (file: File) => {
    try {
      const colours = await paletteFromImage(file);
      edit({ colours, locks: colours.map(() => false) });
      setActiveColour(null);
      say("Colours taken from your image. It never left this device.");
    } catch (error) {
      say(error instanceof ImagePaletteError ? IMAGE_TROUBLE[error.reason] : IMAGE_TROUBLE.unreadable);
    }
  }, [edit, say]);
  const [dropping, setDropping] = useState(false);
  const dragsFiles = (event: ReactDragEvent) => event.dataTransfer.types.includes("Files");
  // A palette from an Inspora work replaces the colours (and their locks); its work is credited while they stay.
  const applyPalette = useCallback((palette: ArchivePalette) => {
    edit(palettePatch(palette, latest.current));
    setActiveColour(null);
    setOfferFor(null);
  }, [edit]);
  // The swatches: add, remove, reverse, lock and pick keep each lock with its colour.
  const swatchSet: SwatchSet = { colours: design.colours, locks: design.locks };
  const editSwatches = (next: SwatchSet) => edit({ colours: next.colours, locks: next.locks });
  // A visit to a colour in the picker is one step, landed when the picker closes; Escape (heard by the picker,
  // wherever the focus is) drops it, and a colour just added with it.
  const pick = (next: SwatchSet) => {
    endTrial();
    dispatch({ type: "pick", patch: { colours: next.colours, locks: next.locks } });
  };
  const openColour = (index: number | null) => {
    commit();
    setActiveColour(index);
  };
  const addAndOpen = () => {
    commit();
    pick(addColour(swatchSet));
    setActiveColour(design.colours.length);
  };
  // Enter in the hex field: the colour lands as a step and the focus goes back to its swatch.
  const closeColour = (index: number) => {
    openColour(null);
    requestAnimationFrame(() => swatchRow.current?.querySelectorAll("button")[index]?.focus());
  };
  const cancelColour = (index: number) => {
    dispatch({ type: "cancel" });
    setActiveColour(null);
    // Back to its swatch; a colour just added is gone, and + has its place.
    requestAnimationFrame(() => swatchRow.current?.querySelectorAll("button")[index]?.focus());
  };
  const toggleEffect = useCallback((id: EffectId) => {
    const now = latest.current;
    const has = now.effects.some((e) => e.id === id);
    edit({ effects: toggledEffects(now, id) });
    if (!has) setOpenEffect(null);
  }, [edit]);
  // The next row slides up under the pointer as one goes, so a second press this soon is the same double-click.
  const removedAt = useRef(-Infinity);
  const removeEffect = (id: EffectId, at: number) => {
    if (at - removedAt.current < REMOVE_AGAIN_MS) return;
    removedAt.current = at;
    toggleEffect(id);
  };
  const setEffect = (id: string, patch: Partial<Design["effects"][number]>, live?: boolean) =>
    edit({ effects: design.effects.map((e) => (e.id === id ? { ...e, ...patch } : e)) }, live);

  const panelShown = phone || panelOpen;
  const hidePanel = () => setPanelOpen(false);
  const openSection = (id: Section) => {
    // a newly chosen tab starts at its top, not where the last one was scrolled to
    if (id !== section) panelScroll.current?.scrollTo({ top: 0 });
    setSection(id);
    writeTab(id);
    if (id !== "export") setLastEdited(id);
    setPanelOpen(true);
  };
  const chooseSection = (id: Section) => {
    endTrial();
    if (!phone && id === section && panelOpen) return hidePanel();
    openSection(id);
  };
  // Arrow keys move along the rail and show that part, as tabs do; Home and End jump to the ends.
  const moveTab = (event: ReactKeyboardEvent<HTMLElement>) => {
    const index = tabs.findIndex((s) => s.id === section);
    const offset = { ArrowDown: 1, ArrowRight: 1, ArrowUp: -1, ArrowLeft: -1, Home: -tabs.length, End: tabs.length }[event.key];
    if (!offset) return;
    event.preventDefault();
    const next = tabs[Math.max(0, Math.min(tabs.length - 1, index + offset))].id;
    openSection(next);
    event.currentTarget.querySelector<HTMLElement>(`#tab-${next}`)?.focus();
  };
  // The presets sidebar folds away to give the picture more room; the toolbar's first button brings it back.
  const hideLibrary = () => {
    endTrial();
    setLibraryOpen(false);
    requestAnimationFrame(() => libraryTrigger.current?.focus());
  };
  const showLibrary = () => {
    setLibraryOpen(true);
    // The search, or the view tabs when there's nothing to search.
    requestAnimationFrame(() => (searchRef.current ?? document.getElementById(`presets-view-${presetsView}`))?.focus());
  };
  const loadSaved = (item: SavedPreset) => {
    edit({ ...item.design, frame: design.frame });
    setViewOriginal(false);
    setActiveColour(null);
    setOfferFor(null);
  };

  // The presets, in their sidebar on wide screens (else under the rail's Presets tab), filtered by the search.
  // Every preset stays mounted while searching, so its preview is drawn once; the ones that don't match hide.
  const words = searchWords(query);
  const searching = words.length > 0;
  const chosenPreset = design.origin.preset;
  const presetGroups = useMemo(() => {
    const terms = searchWords(query);
    return presetGroupsAll.map((group) => {
      const shown = terms.length ? group.items.filter((p) => terms.every((w) => p.find.includes(w))) : group.items;
      return { ...group, shown, tabStop: shown[firstFocusable(shown, (x) => x.slug === chosenPreset)]?.slug };
    });
  }, [presetGroupsAll, query, chosenPreset]);
  const found = presetGroups.reduce((n, g) => n + g.shown.length, 0);
  // While nothing has the focus, ← and → step through the presets as listed (those a search shows), round the ends.
  const stepPreset = useEffectEvent((forward: boolean) => {
    const order = presetGroups.flatMap((group) => group.shown.map((item) => item.slug));
    if (!order.length) return;
    const at = order.indexOf(latest.current.origin.preset ?? "");
    const next = order[at < 0 ? (forward ? 0 : order.length - 1) : (at + (forward ? 1 : -1) + order.length) % order.length];
    choosePreset(next);
    // its tile comes into view, once marked chosen
    requestAnimationFrame(() => document.getElementById("presets-view-inspora-panel")?.querySelector("[aria-selected=true]")?.scrollIntoView({ block: "nearest" }));
  });
  // Single keys pause while a menu or the colour picker is open; R also while Export shows, where a shuffle
  // would change what's being exported.
  const keysPaused = useEffectEvent((key: string) => frameOpen || shapeOpen || activeColour !== null || (key === "r" && section === "export" && panelShown));

  // Escape hides a tooltip that shows; the next move of the pointer or of the focus brings tips back.
  const [tipsOff, setTipsOff] = useState(false);
  useEffect(() => {
    if (tipsOff) {
      const back = () => setTipsOff(false);
      window.addEventListener("pointermove", back);
      window.addEventListener("focusin", back);
      return () => {
        window.removeEventListener("pointermove", back);
        window.removeEventListener("focusin", back);
      };
    }
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setTipsOff(true);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [tipsOff]);

  // The editor's keys (the toolbar's shortcuts, the presets' arrows, play and pause).
  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      if (event.defaultPrevented) return;
      const target = event.target as HTMLElement;
      const mod = event.metaKey || event.ctrlKey;
      const key = event.key.toLowerCase();
      // Saving works from anywhere on the page, so the browser's "Save page" never opens.
      if (mod && !event.shiftKey && !event.altKey && key === "s") {
        event.preventDefault();
        saveDesign();
        return;
      }
      if (target.closest("input:not([type=range]), textarea, [contenteditable=true]")) return;
      if (mod && key === "z") {
        event.preventDefault();
        step(event.shiftKey ? "redo" : "undo");
      } else if (mod && key === "y") {
        event.preventDefault();
        step("redo");
      } else if (!mod && !event.altKey) {
        if (keysPaused(key)) return;
        if (key === "r") shuffle();
        else if (key === "/" && searchRef.current?.offsetParent) {
          // "/" jumps to the presets search, while it's on screen.
          event.preventDefault();
          searchRef.current.focus();
        } else if (key === "f" && canGoFullscreen()) {
          event.preventDefault();
          toggleFullscreen();
        } else if ((key === "arrowright" || key === "arrowleft") && target === document.body) {
          event.preventDefault();
          stepPreset(key === "arrowright");
        } else if (key === " " && (target === document.body || target.closest("[data-stage]"))) {
          // Space plays and pauses when nothing else has the focus (on a button or a tile, Space presses it).
          event.preventDefault();
          togglePlay();
        }
      }
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [shuffle, saveDesign, step, toggleFullscreen, togglePlay]);
  const savedShown = searching ? saved.filter((p) => words.every((w) => fold(`${p.name} ${shapeName(p.design.look)}`).includes(w))) : saved;
  const noMatch = useCallback((what: string) => (
    <div className={styles.empty}>
      <p>No {what} match “{query.trim()}”.</p>
      <button type="button" className={styles.textButton} onClick={() => { setQuery(""); searchRef.current?.focus(); }}>Clear search</button>
    </div>
  ), [query]);
  const presetList = useMemo(() => (
    <>
      {presetGroups.map((group) => (
        <OptionGroup key={group.label} label={group.label} count={group.shown.length} columns="small" forceOpen={searching} hidden={!group.shown.length} onPreviewEnd={leaveTrial}>
          {group.items.map((p) => {
            const preset = presetById(p.slug)!;
            return (
              <Option
                key={p.slug}
                label={p.by ? `${p.title}, after ${p.by}` : p.title}
                selected={chosenPreset === p.slug}
                focusable={p.slug === group.tabStop}
                hidden={!group.shown.includes(p)}
                onPreview={() => tryOn(p.title, fromPreset(preset, latest.current.frame))}
                onSelect={() => choosePreset(p.slug)}
              >
                <Still design={presetDesign(preset)} className={styles.tileThumb} width={160} height={112} />
                <span className={styles.tileName}>{p.title}</span>
                {p.by ? <span className={styles.tileMeta}>{p.by}</span> : null}
              </Option>
            );
          })}
        </OptionGroup>
      ))}
      {searching && !found ? noMatch("presets") : null}
    </>
  ), [presetGroups, chosenPreset, searching, found, noMatch, tryOn, choosePreset, leaveTrial]);
  // Saved presets: newest first, tried by hovering and kept by clicking, like the others; the pencil renames one,
  // × takes one out (with Undo). They're the account's: signed out, the view offers sign-in instead.
  const savedNote = (title: string, text: string, action?: ReactNode, busy?: boolean) => (
    <div className={styles.savedEmpty} aria-busy={busy || undefined}>
      <span className={styles.savedEmptyIcon}><Bookmark size={18} strokeWidth={1.75} aria-hidden="true" /></span>
      <p><b>{title}</b>{text}</p>
      {action}
    </div>
  );
  const fromBrowser = browserSaves.length
    ? ` ${browserSaves.length === 1 ? "The design saved in this browser moves" : `The ${browserSaves.length} designs saved in this browser move`} there when you sign in.`
    : "";
  const savedList =
    savedStatus === "signed-out" ? (
      savedNote(
        "Save designs to your account",
        `Sign in to keep the designs you save and open them on any device.${fromBrowser}`,
        account.signIn ? <button type="button" className={styles.secondary} onClick={account.signIn}>Sign in</button> : null,
      )
    ) : savedStatus === "loading" ? (
      savedNote("Saved presets", "Loading your saved designs…", null, true)
    ) : savedStatus === "failed" ? (
      savedNote("Couldn’t load your saved designs", "Check your connection and try again.", <button type="button" className={styles.secondary} onClick={retrySaved}>Try again</button>)
    ) : saved.length ? (
      <>
        <ul className={styles.savedGrid} aria-label="Saved presets" onPointerLeave={leaveTrial}>
          {saved.map((item) => (
            <li key={item.key} hidden={!savedShown.includes(item)}>
              {renaming === item.key ? (
                <div className={styles.savedTile} data-renaming>
                  <Still design={item.design} className={styles.tileThumb} width={160} height={112} />
                  <input
                    className={styles.savedNameInput}
                    defaultValue={item.name}
                    maxLength={60}
                    aria-label={`New name for ${item.name}`}
                    autoFocus
                    autoComplete="off"
                    spellCheck={false}
                    enterKeyHint="done"
                    onFocus={(event) => event.currentTarget.select()}
                    onKeyDown={(event) => {
                      if (event.key === "Enter") finishRename(item, event.currentTarget.value);
                      else if (event.key === "Escape") {
                        event.stopPropagation();
                        finishRename(item, null);
                      }
                    }}
                    onBlur={(event) => renaming === item.key && finishRename(item, event.currentTarget.value)}
                  />
                </div>
              ) : (
                <button
                  type="button"
                  className={styles.savedTile}
                  data-saved-tile={item.key}
                  aria-current={item === savedMatch || undefined}
                  onClick={() => loadSaved(item)}
                  onPointerEnter={(event) => event.pointerType === "mouse" && tryOn(item.name, { ...item.design, frame: design.frame })}
                >
                  <Still design={item.design} className={styles.tileThumb} width={160} height={112} />
                  <span className={styles.tileName}>{item.name}</span>
                </button>
              )}
              {renaming === item.key ? null : (
                <>
                  <button type="button" className={styles.savedRename} aria-label={`Rename ${item.name}`} {...OWN_DISABLED_STATE} disabled={!item.id} onClick={() => setRenaming(item.key)}>
                    <Pencil size={11} strokeWidth={2} aria-hidden="true" />
                  </button>
                  <button
                    type="button"
                    className={styles.savedRemove}
                    aria-label={`Remove ${item.name}`}
                    {...OWN_DISABLED_STATE}
                    disabled={!item.id}
                    onClick={(event) => {
                      // The focus moves on to the preset that takes its place (or the one before, or the Saved tab).
                      const hadFocus = event.currentTarget === document.activeElement;
                      const at = savedShown.indexOf(item);
                      const next = savedShown[at + 1] ?? savedShown[at - 1];
                      removeSaved(item);
                      if (hadFocus) focusSaved(next?.key, () => document.getElementById("presets-view-saved"));
                    }}
                  >
                    <X size={12} strokeWidth={2.25} aria-hidden="true" />
                  </button>
                </>
              )}
            </li>
          ))}
        </ul>
        {searching && !savedShown.length ? noMatch("saved presets") : null}
      </>
    ) : (
      savedNote("No saved presets yet", "Designs you save with the bookmark in the toolbar show up here.", <button type="button" className={styles.secondary} onClick={saveDesign}>Save this design</button>)
    );
  // Inspora's presets or your saved ones, then the search, over the presets.
  const presetsTop = (
    <div className={styles.panelTop}>
      <Switcher
        id="presets-view"
        label="Presets to show"
        value={presetsView}
        onChange={(view) => { endTrial(); setPresetsView(view); }}
        options={[{ value: "inspora", label: "Inspora" }, { value: "saved", label: "Saved", count: savedStatus === "ready" ? saved.length : undefined }]}
      />
      {presetsView === "inspora" || (savedStatus === "ready" && saved.length) ? (
        <SearchField value={query} onChange={setQuery} inputRef={searchRef} placeholder={presetsView === "saved" ? "Search saved presets" : `Search ${presetCount} presets`} />
      ) : null}
    </div>
  );
  // Both views stay mounted, so switching between them doesn't draw every preview again.
  const presetsBody = (
    <>
      <div id="presets-view-inspora-panel" role="tabpanel" aria-labelledby="presets-view-inspora" className={styles.view} hidden={presetsView !== "inspora"}>{presetList}</div>
      <div id="presets-view-saved-panel" role="tabpanel" aria-labelledby="presets-view-saved" className={styles.view} hidden={presetsView !== "saved"}>{savedList}</div>
      <p className={styles.srOnly} aria-live="polite">
        {!searching ? "" : presetsView === "saved" ? `${savedShown.length} saved ${savedShown.length === 1 ? "preset" : "presets"} found` : `${found} ${found === 1 ? "preset" : "presets"} found`}
      </p>
    </>
  );

  // The Shape tab starts with this menu of every shape, over the shape's settings.
  const shapeMenu = (
    <div className={styles.panelTop}>
      <button
        ref={shapeTrigger}
        type="button"
        className={styles.shapeSelect}
        aria-haspopup="dialog"
        aria-expanded={shapeOpen}
        aria-label={`Shape: ${look.name}. Choose another shape`}
        onClick={() => (shapeOpen ? closeShape() : setShapeOpen(true))}
      >
        <Still design={{ ...design, effects: [] }} className={styles.shapeSelectThumb} width={96} height={72} />
        <span className={styles.shapeSelectText}>
          <b>{look.name}</b>
          <span>{look.about}</span>
        </span>
        <ChevronDown size={16} aria-hidden="true" />
      </button>
      <Picker open={shapeOpen} onClose={closeShape} title="Shapes" description="Every shape keeps your colours and settings." className={styles.popShapes} returnFocus={shapeTrigger} bare>
        {shapeOpen ? (
          <OptionGroup label={phone ? `${LOOKS.length} shapes` : `${LOOKS.length} shapes · hover to try one`} columns="menu" onPreviewEnd={leaveTrial}>
            {LOOKS.map((l, i) => {
              const form = l.shapeAfter;
              const by = form ? (works[form.post]?.creator.name ?? form.creator.name) : undefined;
              return (
                <Option
                  key={l.id}
                  label={`${l.name}${by ? `, after ${by}` : ""}: ${l.about}`}
                  selected={design.look === l.id}
                  focusable={i === firstFocusable(LOOKS, (x) => x.id === design.look)}
                  onPreview={() => tryOn(l.name, { ...design, ...lookPatch(l.id) })}
                  onSelect={() => {
                    edit(lookPatch(l.id));
                    setOfferFor(l.id);
                    setShapeOpen(false);
                    shapeTrigger.current?.focus();
                  }}
                >
                  {/* each shape at its defaults in its own colours (hovering tries it in yours) */}
                  <Still design={lookDesign(l, 0)} className={styles.menuThumb} width={112} height={80} />
                  <span className={styles.menuText}>
                    <b>{l.name}</b>
                    <span>{l.about}</span>
                    {by ? <small>Shape after {by}</small> : null}
                  </span>
                  <Check size={16} className={styles.menuCheck} aria-hidden="true" />
                </Option>
              );
            })}
          </OptionGroup>
        ) : null}
      </Picker>
    </div>
  );
  // What the tab shows first. On larger screens it stays at the top of the panel while the rest scrolls; on phones
  // it scrolls with the rest, so the half under the picture moves as one, as the Colours tab does (user, 2026-12-07).
  const panelTop = (
    <>
      {section === "presets" ? presetsTop : null}
      {section === "shape" ? shapeMenu : null}
      {section === "export" ? (
        <div className={styles.panelTop}>
          <ExportKinds value={exportChoice.kind} onChange={(kind) => setExportChoice({ ...exportChoice, kind })} />
        </div>
      ) : null}
    </>
  );

  // The palettes from works and the effect tiles change only with what they show: the palette or effects chosen.
  const chosenPalette = design.origin.palette;
  const paletteTiles = useMemo(() => (
    <OptionGroup label="From works on Inspora" count={palettes.length} columns="palettes" hidden={!palettes.length} onPreviewEnd={leaveTrial}>
      {palettes.map((p, i) => {
        const from = works[p.post];
        return (
          <Option
            key={p.post}
            label={`${from.title}, colours by @${from.creator.username}`}
            selected={chosenPalette === p.post}
            focusable={i === firstFocusable(palettes, (x) => x.post === chosenPalette)}
            onPreview={() => tryOn(`${from.title}’s colours`, { ...latest.current, ...palettePatch(p, latest.current) })}
            onSelect={() => applyPalette(p)}
          >
            <span className={styles.paletteStrip}>{p.colours.map((c, k) => <i key={k} style={{ background: c }} />)}</span>
            <span className={styles.tileName}>{from.title}</span>
            <span className={styles.tileMeta}>@{from.creator.username}</span>
          </Option>
        );
      })}
    </OptionGroup>
  ), [palettes, works, chosenPalette, tryOn, applyPalette, leaveTrial]);
  const effectsOn = design.effects.map((e) => e.id).join(" ");
  const effectTiles = useMemo(() => {
    const on = new Set(effectsOn.split(" "));
    return EFFECTS_BY_GROUP.map(({ group, effects }) => (
      <OptionGroup key={group} label={group} count={effects.length} columns="small" multiple onPreviewEnd={leaveTrial}>
        {effects.map((e, i) => (
          <Option
            key={e.id}
            label={e.name}
            selected={on.has(e.id)}
            focusable={i === 0}
            onPreview={() => tryOn(on.has(e.id) ? `without ${e.name}` : e.name, { ...latest.current, effects: toggledEffects(latest.current, e.id as EffectId) })}
            onSelect={() => toggleEffect(e.id as EffectId)}
          >
            <Still design={effectTile(e)} phase={EFFECT_TILE_PHASE} view={effectView(e)} className={styles.tileThumb} width={160} height={112} />
            <span className={styles.tileName}>{e.name}</span>
          </Option>
        ))}
      </OptionGroup>
    ));
  }, [effectsOn, tryOn, toggleEffect, leaveTrial]);

  const offer = offerFor === design.look && !sameColourSet(design.colours, look.palette);
  // Only the open tab's body is built.
  const body: Record<Section, () => ReactNode> = {
    presets: () => presetsBody,
    shape: () => (
      <>
        {offer ? (
          <div className={styles.offer}>
            <Swatches colours={look.palette} small />
            <span>{look.name}’s own colours</span>
            <button type="button" className={styles.textButton} onClick={() => edit({ colours: [...look.palette], locks: look.palette.map(() => false) })}>Use</button>
          </div>
        ) : null}
        <Group
          title="Adjust"
          action={
            <button type="button" className={styles.headAction} aria-label="Rearrange: the same shape, moved around" onClick={(e) => { turnIcon(e, 360); edit({ seed: (design.seed + 1) % 256 }); }}>
              <Dices size={14} aria-hidden="true" />Rearrange
            </button>
          }
        >
          <Slider label="Size" value={design.size} min={0.5} max={2} onLive={(v) => edit({ size: v }, true)} onCommit={commit} />
          <Slider label="Warp" value={design.warp} onLive={(v) => edit({ warp: v }, true)} onCommit={commit} />
          <Slider label="Speed" value={design.speed} max={2} onLive={(v) => edit({ speed: v }, true)} onCommit={commit} />
          {look.extra ? <Slider label={look.extra.label} value={design.extra} onLive={(v) => edit({ extra: v }, true)} onCommit={commit} /> : null}
        </Group>
        <Group
          title="Position"
          action={
            <button type="button" className={styles.headAction} {...OWN_DISABLED_STATE} disabled={atHome} onClick={() => edit({ centre: home })}>
              <LocateFixed size={14} aria-hidden="true" />Reset centre
            </button>
          }
        >
          <div className={styles.field}>
            <span className={styles.fieldLabel}>Mirror</span>
            <div className={styles.segmented}>
              {/* Lucide names these icons after the axis they flip across: the left–right mirror is its "vertical" one. */}
              <button type="button" aria-pressed={design.mirror[0]} onClick={() => edit({ mirror: [!design.mirror[0], design.mirror[1]] })}><FlipVertical2 size={14} aria-hidden="true" />Left–right</button>
              <button type="button" aria-pressed={design.mirror[1]} onClick={() => edit({ mirror: [design.mirror[0], !design.mirror[1]] })}><FlipHorizontal2 size={14} aria-hidden="true" />Top–bottom</button>
            </div>
          </div>
          <hr className={styles.groupRule} />
          <label className={styles.switchRow}>
            <span>Follow the pointer<small>Kept on this device, not in the design.</small></span>
            <span className={styles.switch}>
              <input type="checkbox" role="switch" checked={followPointer} onChange={(e) => setFollowPointer(e.target.checked)} />
              <i aria-hidden="true" />
            </span>
          </label>
        </Group>
        <p className={styles.note}>Drag or tap the picture to move its centre, or focus the centre and use the arrow keys. A double tap puts it back.</p>
        {shapeCredit ? (
          <p className={styles.note}>
            Shape after {shapeCredit.href ? <Link href={shapeCredit.href as Route}>{shapeCredit.title}</Link> : shapeCredit.title} by {shapeCredit.creator.name}
          </p>
        ) : null}
      </>
    ),
    colours: () => (
      <>
        <Group title="Your colours">
          <div ref={swatchRow} className={styles.swatchRow} role="group" aria-label="Colours">
            {design.colours.map((colour, i) => (
              <button
                key={i}
                type="button"
                className={styles.swatch}
                style={{ background: colour }}
                aria-label={`Colour ${i + 1}, ${colour}${design.locks[i] ? ", locked" : ""}`}
                aria-expanded={activeColour === i}
                data-locked={design.locks[i] || undefined}
                onClick={() => openColour(activeColour === i ? null : i)}
              />
            ))}
            {design.colours.length < MAX_COLOURS ? (
              <button type="button" className={`${styles.swatch} ${styles.addSwatch}`} aria-label="Add a colour" onClick={addAndOpen}>
                <Plus size={16} aria-hidden="true" />
              </button>
            ) : null}
          </div>
          {activeColour !== null && design.colours[activeColour] ? (
            <ColourPicker
              colour={design.colours[activeColour]}
              onLive={(hex) => pick(setColour(swatchSet, activeColour, hex))}
              onCancel={() => cancelColour(activeColour)}
              onDone={() => closeColour(activeColour)}
            >
              <button
                type="button"
                className={styles.iconButton}
                aria-pressed={design.locks[activeColour]}
                aria-label={design.locks[activeColour] ? "Unlock this colour" : "Lock this colour (Shuffle keeps it)"}
                onClick={() => pick(toggleLock(swatchSet, activeColour))}
              >
                {design.locks[activeColour] ? <Lock size={16} aria-hidden="true" /> : <LockOpen size={16} aria-hidden="true" />}
              </button>
              <button
                type="button"
                className={styles.iconButton}
                aria-label="Remove this colour"
                {...OWN_DISABLED_STATE}
                disabled={design.colours.length <= MIN_COLOURS}
                onClick={() => { pick(removeColour(swatchSet, activeColour)); openColour(null); }}
              >
                <Trash2 size={16} aria-hidden="true" />
              </button>
            </ColourPicker>
          ) : null}
          <div className={styles.actionRow}>
            <button type="button" className={styles.textButton} onClick={(e) => { turnIcon(e, 180); shuffle(); }}><Shuffle size={14} aria-hidden="true" />Shuffle <kbd>R</kbd></button>
            <button type="button" className={styles.textButton} onClick={() => editSwatches(reverseColours(swatchSet))}><ArrowLeftRight size={14} aria-hidden="true" />Reverse</button>
            <button type="button" className={styles.textButton} onClick={() => imageInput.current?.click()}><ImageUp size={14} aria-hidden="true" />From image</button>
            <button type="button" className={styles.textButton} aria-expanded={hexOpen} aria-controls="hex-list" onClick={() => setHexOpen(!hexOpen)}><Hash size={14} aria-hidden="true" />Hex codes</button>
            <input
              ref={imageInput}
              type="file"
              accept="image/*"
              hidden
              onChange={(event) => {
                const file = event.target.files?.[0];
                event.target.value = "";
                if (file) void coloursFromImage(file);
              }}
            />
          </div>
          {hexOpen ? (
            // Typed or pasted codes apply as they become a list of 2 to 6, and land as one step when the field is left.
            <label className={styles.hexList}>
              <span className={styles.srOnly}>The colours as hex codes</span>
              <textarea
                id="hex-list"
                className={styles.hexField}
                rows={2}
                spellCheck={false}
                autoCapitalize="off"
                autoComplete="off"
                value={hexTyped ?? design.colours.join(" ")}
                aria-invalid={(hexTyped !== null && !hexList(hexTyped)) || undefined}
                aria-describedby="hex-list-hint"
                onFocus={() => setHexTyped(design.colours.join(" "))}
                onChange={(event) => {
                  setHexTyped(event.target.value);
                  const colours = hexList(event.target.value);
                  if (colours && colours.join(" ") !== design.colours.join(" ")) {
                    setActiveColour(null);
                    edit({ colours, locks: locksFor(colours, swatchSet) }, true);
                  }
                }}
                onBlur={() => {
                  setHexTyped(null);
                  commit();
                }}
                onKeyDown={(event) => {
                  if (event.key === "Enter") {
                    event.preventDefault();
                    event.currentTarget.blur();
                  }
                }}
              />
              <small id="hex-list-hint">2 to 6 codes, like #1A1A1C, #F4E9DC</small>
            </label>
          ) : null}
        </Group>
        {paletteTiles}
      </>
    ),
    effects: () => (
      <>
        <Group
          title="Your effects"
          action={
            design.effects.length ? (
              <button type="button" className={styles.headAction} aria-label="Clear: take every effect off" onClick={() => { edit({ effects: [] }); setOpenEffect(null); }}>
                <Eraser size={14} aria-hidden="true" />Clear
              </button>
            ) : undefined
          }
        >
          {design.effects.length ? (
            <ol className={styles.effectList} aria-label="Effects, in the order they apply">
              {design.effects.map((stacked) => {
                const effect = effectById(stacked.id);
                if (!effect) return null;
                const expanded = openEffect === stacked.id;
                return (
                  <li key={stacked.id}>
                    <div className={styles.effectHead}>
                      <b>{effect.name}</b>
                      <span>{effect.group}</span>
                      {effect.b || effect.modes.length ? (
                        <button type="button" className={styles.iconButton} aria-expanded={expanded} aria-label={`More ${effect.name} settings`} data-tip="More settings" onClick={() => setOpenEffect(expanded ? null : stacked.id)}><Ellipsis size={16} aria-hidden="true" /></button>
                      ) : null}
                      <button type="button" className={styles.iconButton} aria-label={`Remove ${effect.name}`} onClick={(event) => removeEffect(effect.id as EffectId, event.timeStamp)}><X size={16} aria-hidden="true" /></button>
                    </div>
                    <Slider label={effect.a.label} name={`${effect.name} ${effect.a.label.toLowerCase()}`} value={stacked.a} onLive={(v) => setEffect(stacked.id, { a: v }, true)} onCommit={commit} />
                    {expanded ? (
                      <div className={styles.effectMore}>
                        {effect.b ? <Slider label={effect.b.label} name={`${effect.name} ${effect.b.label.toLowerCase()}`} value={stacked.b} onLive={(v) => setEffect(stacked.id, { b: v }, true)} onCommit={commit} /> : null}
                        {effect.modes.map((mode, m) => (
                          <div key={mode.label} className={styles.field}>
                            <span className={styles.fieldLabel}>{mode.label}</span>
                            <div className={styles.segmented} role="radiogroup" aria-label={`${effect.name} ${mode.label.toLowerCase()}`} data-count={mode.options.length} onKeyDown={chooseRadio}>
                              {mode.options.map((option, o) => (
                                <button key={option} type="button" role="radio" aria-checked={stacked.modes[m] === o} tabIndex={stacked.modes[m] === o ? 0 : -1} onClick={() => setEffect(stacked.id, { modes: stacked.modes.map((v, k) => (k === m ? o : v)) })}>{option}</button>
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
          ) : (
            <p className={styles.note}>No effects yet. Pick any below; they stack in a fixed order, and a second pick removes one.</p>
          )}
        </Group>
        {effectTiles}
        <p className={styles.note}>Previews share one sample so they’re easy to compare; texture effects are shown magnified.</p>
      </>
    ),
    export: () => (
      <>
        <ExportOptions design={design} credits={creditLine} choice={exportChoice} onChange={setExportChoice} exporter={exporter} code={codeExporter} stageRatio={stageRatio} />
        {/* Phones pin only the main action, so the short panel keeps room for the choices; the rest follow them. */}
        {phone ? <ExportMore choice={exportChoice} exporter={exporter} code={codeExporter} onCopyLink={copyLink} copyingLink={linkBusy} /> : null}
      </>
    ),
  };

  const pickFrame = (frame: Frame) => {
    edit({ frame });
    setFrameOpen(false);
    frameTrigger.current?.focus();
  };
  const openFrameMenu = () => {
    if (frameOpen) return setFrameOpen(false);
    // Custom starts from the frame's own size: a custom frame's, else its first export size.
    const size = customSize(design.frame);
    const first = size ? null : imageSizes(design.frame, "one", stageRatio)[0];
    setCustom(size ? { w: String(size[0]), h: String(size[1]) } : { w: String(first!.width), h: String(first!.height) });
    setCustomInvalid(false);
    setFrameOpen(true);
  };
  const frameOption = ([frame, name, use]: [Frame, string, string]) => (
    <button key={frame} type="button" role="radio" aria-checked={design.frame === frame} tabIndex={design.frame === frame || (frame === "fill" && !NAMED_FRAMES.includes(design.frame)) ? 0 : -1} onClick={() => pickFrame(frame)}>
      <span className={styles.glyphBox}><FrameGlyph frame={frame} /></span>
      <span className={styles.frameText}>{name}<small>{use}</small></span>
    </button>
  );
  const keys = apple ? { undo: "⌘Z", redo: "⇧⌘Z", save: "⌘S" } : { undo: "Ctrl+Z", redo: "Ctrl+Shift+Z", save: "Ctrl+S" };

  return (
    <main
      className={styles.editor}
      data-phone={phone || undefined}
      data-wide={wide || undefined}
      data-library-hidden={(wide && !libraryOpen) || undefined}
      data-panel-hidden={!panelShown || undefined}
      data-exporting={section === "export" || undefined}
      data-tips-off={tipsOff || undefined}
    >
      <h1 className={styles.srOnly}>Moving Backgrounds</h1>

      {wide ? (
        <aside id="presets" className={styles.library} aria-labelledby="presets-title" hidden={!libraryOpen}>
          <div className={styles.panelHead}>
            <h2 id="presets-title" className={styles.panelTitle}>Presets</h2>
            <button type="button" className={styles.iconButton} aria-label="Hide presets" data-tip="Hide presets" onClick={hideLibrary}>
              <PanelLeftClose size={16} strokeWidth={1.75} aria-hidden="true" />
            </button>
          </div>
          {presetsTop}
          <div ref={scrollFade} className={styles.sections}>
            <div className={styles.sectionBody}>{presetsBody}</div>
          </div>
        </aside>
      ) : null}

      {/* The picture's toolbar: history on the left, the frame in the middle, quick changes and Save on the right. */}
      <div className={styles.toolbar} role="toolbar" aria-label="Design">
        <div className={styles.toolGroup}>
          {wide && !libraryOpen ? (
            <>
              <button ref={libraryTrigger} type="button" className={styles.toolButton} data-icon aria-label="Show presets" aria-controls="presets" aria-expanded={false} data-tip="Show presets" data-tip-side="bottom-start" onClick={showLibrary}>
                <PanelLeftOpen size={16} strokeWidth={1.75} aria-hidden="true" />
              </button>
              <span className={styles.divider} aria-hidden="true" />
            </>
          ) : null}
          <button type="button" className={styles.toolButton} data-icon aria-label="Undo" aria-keyshortcuts={apple ? "Meta+Z" : "Control+Z"} data-tip={`Undo · ${keys.undo}`} data-tip-side="bottom-start" {...OWN_DISABLED_STATE} disabled={!steps.past.length && !steps.draftBase && !steps.colourBase} onClick={() => step("undo")}><Undo2 size={16} strokeWidth={1.75} aria-hidden="true" /></button>
          <button type="button" className={styles.toolButton} data-icon aria-label="Redo" aria-keyshortcuts={apple ? "Shift+Meta+Z" : "Control+Shift+Z"} data-tip={`Redo · ${keys.redo}`} data-tip-side="bottom-start" {...OWN_DISABLED_STATE} disabled={!steps.future.length || steps.draftBase !== null || steps.colourBase !== null} onClick={() => step("redo")}><Redo2 size={16} strokeWidth={1.75} aria-hidden="true" /></button>
        </div>
        <div className={styles.toolMiddle}>
          <button ref={frameTrigger} type="button" className={styles.toolButton} aria-haspopup="dialog" aria-expanded={frameOpen} aria-label={`Frame: ${frameName(design.frame)}`} onClick={openFrameMenu}>
            <span className={styles.glyphBox}><FrameGlyph frame={design.frame} /></span>{frameName(design.frame)}<ChevronDown size={14} aria-hidden="true" />
          </button>
          <Picker open={frameOpen} onClose={closeFrame} title="Frame" description="Export sizes follow the frame." className={styles.popFrame} returnFocus={frameTrigger} bare>
            <div className={styles.frameMenu}>
              <div className={styles.frameCols} role="radiogroup" aria-label="Frame" onKeyDown={moveRadio}>
                <div className={styles.frameCol}><p className={styles.frameHead}>Frame</p>{FRAMES.map(frameOption)}</div>
                <div className={styles.frameCol}><p className={styles.frameHead}>In use</p>{PLACEMENT_MENU.map(frameOption)}</div>
              </div>
              <form
                className={styles.customSize}
                noValidate
                onSubmit={(event) => {
                  event.preventDefault();
                  const frame = customFrom(custom.w, custom.h);
                  if (!frame) {
                    setCustomInvalid(true);
                    event.currentTarget.querySelectorAll("input")[Number(custom.w) ? 1 : 0]?.focus();
                    return;
                  }
                  const [w, h] = customSize(frame)!;
                  setCustom({ w: String(w), h: String(h) });
                  pickFrame(frame);
                }}
              >
                <p className={styles.frameHead}>Custom</p>
                <label><input aria-label="Width in pixels" aria-invalid={(customInvalid && !Number(custom.w)) || undefined} inputMode="numeric" value={custom.w} onFocus={(e) => e.currentTarget.select()} onChange={(e) => { setCustomInvalid(false); setCustom({ ...custom, w: e.target.value.replace(/\D/g, "").slice(0, 5) }); }} /><span aria-hidden="true">W</span></label>
                <span aria-hidden="true">×</span>
                <label><input aria-label="Height in pixels" aria-invalid={(customInvalid && !Number(custom.h)) || undefined} inputMode="numeric" value={custom.h} onFocus={(e) => e.currentTarget.select()} onChange={(e) => { setCustomInvalid(false); setCustom({ ...custom, h: e.target.value.replace(/\D/g, "").slice(0, 5) }); }} /><span aria-hidden="true">H</span></label>
                <button type="submit" className={styles.textButton}>Use</button>
                <small className={styles.customHint}>{customInvalid ? "Give a width and a height, above 0." : `${MIN_SIDE}–${MAX_SIDE} px a side, up to ${MAX_RATIO}:1.`}</small>
              </form>
            </div>
          </Picker>
        </div>
        <div className={styles.toolGroup} data-end>
          <button
            type="button"
            className={styles.toolButton}
            data-icon
            aria-label="Remix: a new shape, colours and effects"
            data-tip="Remix: a new shape, colours and effects"
            data-tip-side="bottom-end"
            onClick={(e) => {
              turnIcon(e, 144);
              edit(remixDesign(design, palettes));
              setActiveColour(null);
              setOfferFor(null);
            }}
          >
            <Sparkles size={16} strokeWidth={1.75} aria-hidden="true" />
          </button>
          <button type="button" className={styles.toolButton} data-icon aria-label="Shuffle colours" aria-keyshortcuts="R" data-tip="Shuffle colours · R" data-tip-side="bottom-end" onClick={(e) => { turnIcon(e, 180); shuffle(); }}><Shuffle size={16} strokeWidth={1.75} aria-hidden="true" /></button>
          <button
            ref={saveButton}
            type="button"
            className={styles.toolButton}
            data-icon
            data-save
            aria-label="Save this design"
            aria-pressed={Boolean(savedMatch)}
            aria-keyshortcuts={apple ? "Meta+S" : "Control+S"}
            data-tip={savedMatch ? `Saved as “${savedMatch.name}” · click to remove` : `Save · ${keys.save}`}
            data-tip-side="bottom-end"
            onClick={() => (savedMatch ? removeSaved(savedMatch) : saveDesign())}
          >
            <Bookmark size={16} strokeWidth={1.75} fill={savedMatch ? "currentColor" : "none"} aria-hidden="true" />
          </button>
        </div>
      </div>

      <div className={styles.work}>
        <div
          ref={stageRef}
          className={styles.stageWrap}
          data-idle={(fullscreen && idle) || undefined}
          onPointerMove={fullscreen ? wake : undefined}
          onDragOver={(event) => {
            if (!dragsFiles(event) || fullscreen) return;
            event.preventDefault();
            event.dataTransfer.dropEffect = "copy";
            setDropping(true);
          }}
          onDragLeave={(event) => {
            if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDropping(false);
          }}
          onDrop={(event) => {
            if (!dragsFiles(event)) return;
            event.preventDefault();
            setDropping(false);
            const file = event.dataTransfer.files[0];
            if (file) void coloursFromImage(file);
          }}
        >
          <Stage
            design={trial?.design ?? design}
            playing={playing && !viewOriginal && !exporter.busy}
            live={steps.draftBase !== null || steps.colourBase !== null}
            follow={followPointer ? 1 : 0}
            home={home}
            onCentre={(centre, live) => edit({ centre }, live)}
            onCentreCommit={commit}
            controls={stageHandle}
            onShape={setStageRatio}
          />
          {dropping ? <p className={styles.dropHint} aria-hidden="true">Drop an image to use its colours</p> : null}
          {trial && !fullscreen ? (
            <p className={styles.trying} aria-hidden="true">Trying <b>{trial.name}</b><span>Click to keep it</span></p>
          ) : null}
          {viewOriginal && work && after ? (
            <div className={styles.original} style={cssStill(after.design.colours)}>
              {original ? <CroppedMedia media={original} crop={after.crop} className={styles.originalMedia} /> : null}
              <p className={styles.originalCredit}>
                <span><b>{work.title}</b> by {work.creator.name}</span>
                <Link href={workHref(work.post) as Route}>Open on Inspora</Link>
                <button ref={backButton} type="button" className={styles.creditButton} onClick={() => showOriginal(false)}>Back to yours</button>
              </p>
            </div>
          ) : (
            <div className={styles.stageControls} role="group" aria-label="Playback">
              {/* While the design is after a work, its original is one press away, next to play and full screen. */}
              {work ? (
                <button
                  ref={originalButton}
                  type="button"
                  className={styles.originalThumb}
                  aria-label={`View the original, ${work.title} by ${work.creator.name}`}
                  data-tip={`View original: ${work.title} by ${work.creator.name}`}
                  data-tip-side="top-end"
                  onClick={() => showOriginal(true)}
                >
                  {originalThumb ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={originalThumb} alt="" />
                  ) : (
                    <ImagePlay size={15} strokeWidth={1.75} aria-hidden="true" />
                  )}
                </button>
              ) : null}
              <button type="button" aria-label={playing ? "Pause" : "Play"} data-tip={`${playing ? "Pause" : "Play"} · Space`} data-tip-side="top" onClick={togglePlay}>
                <span className={styles.morph} data-on={playing}>
                  <Pause size={15} strokeWidth={1.5} fill="currentColor" aria-hidden="true" />
                  <Play size={15} strokeWidth={1.5} fill="currentColor" aria-hidden="true" />
                </span>
              </button>
              {fullscreenable ? (
                <button type="button" aria-label={fullscreen ? "Exit full screen" : "Full screen"} data-tip={`${fullscreen ? "Exit full screen" : "Full screen"} · F`} data-tip-side="top-end" onClick={toggleFullscreen}>
                  <span className={styles.morph} data-on={!fullscreen}>
                    <Maximize size={15} strokeWidth={1.75} aria-hidden="true" />
                    <Minimize size={15} strokeWidth={1.75} aria-hidden="true" />
                  </span>
                </button>
              ) : null}
            </div>
          )}
          {/* No caption row: the picture takes the space. A creator's work coming into the design is credited here
              for a few seconds; it keeps its words while it fades. Screen readers hear the credit from the line below. */}
          {!viewOriginal && !fullscreen ? (
            <p className={styles.stageCredit} data-show={creditNote.shown || undefined} aria-hidden="true">{creditNote.text}</p>
          ) : null}
          <p className={styles.srOnly} aria-live="polite">
            {(() => {
              const from = presetLabel(design.origin.preset, works);
              const name = !from ? "Your own design" : edited ? `Edited from ${from}` : from;
              return creditLine ? `${name}. ${creditLine}` : name;
            })()}
          </p>
        </div>
      </div>

      <div
        className={styles.rail}
        role="tablist"
        aria-label="Edit the background"
        aria-orientation={phone ? "horizontal" : "vertical"}
        data-on-export={section === "export" || undefined}
        style={{ ["--tab" as string]: designTabs.findIndex((s) => s.id === chipTab) } as CSSProperties}
        onKeyDown={moveTab}
      >
        {tabs.map(({ id, label, icon: Icon }) => (
          <button
            key={id}
            id={`tab-${id}`}
            type="button"
            role="tab"
            data-export={id === "export" || undefined}
            aria-selected={section === id}
            aria-expanded={phone ? undefined : section === id && panelShown}
            aria-controls="edit-panel"
            tabIndex={section === id ? 0 : -1}
            aria-label={id === "effects" && design.effects.length ? `${label}: ${design.effects.length}` : undefined}
            onClick={() => chooseSection(id)}
          >
            <span className={styles.railIcon}>
              <Icon size={18} strokeWidth={1.75} aria-hidden="true" />
              {/* How many effects the stack holds; keyed by the number, so a new one pops in. */}
              {id === "effects" && design.effects.length ? <span key={design.effects.length} className={styles.railCount} aria-hidden="true">{design.effects.length}</span> : null}
            </span>
            <span>{label}</span>
          </button>
        ))}
      </div>

      <section id="edit-panel" className={styles.panel} role="tabpanel" aria-labelledby={`tab-${section}`} hidden={!panelShown}>
        <div className={styles.panelHead}>
          <h2 className={styles.panelTitle}>{SECTIONS.find((s) => s.id === section)?.label}</h2>
          {!phone ? (
            <button type="button" className={styles.iconButton} aria-label="Hide panel" data-tip="Hide panel" data-tip-side="bottom-end" onClick={() => { hidePanel(); document.getElementById(`tab-${section}`)?.focus(); }}>
              <PanelRightClose size={16} strokeWidth={1.75} aria-hidden="true" />
            </button>
          ) : null}
        </div>
        {phone ? null : panelTop}
        <div ref={panelSections} className={styles.sections}>
          {phone ? panelTop : null}
          {section === "export" ? (
            <div key={`export-${exportChoice.kind}`} id={`export-kind-${exportChoice.kind}-panel`} role="tabpanel" aria-labelledby={`export-kind-${exportChoice.kind}`} className={styles.sectionBody}>
              {body.export()}
            </div>
          ) : (
            <div key={section} className={styles.sectionBody}>{body[section]()}</div>
          )}
        </div>
        {section === "export" ? <ExportActions choice={exportChoice} exporter={exporter} code={codeExporter} onCopyLink={copyLink} copyingLink={linkBusy} more={!phone} /> : null}
      </section>

      {/* The toast is announced from here; the pill below keeps its words while it fades out, and can't be reached once gone. */}
      <p className={styles.srOnly} role="status">{toastShown ? toast?.text : ""}</p>
      <div ref={toastRef} className={styles.toast} data-show={toastShown || undefined} inert={!toastShown}>
        <span aria-hidden="true">{toast?.text}</span>
        {toast?.undo ? <button type="button" onClick={toast.undo}>Undo</button> : null}
      </div>
    </main>
  );
}
