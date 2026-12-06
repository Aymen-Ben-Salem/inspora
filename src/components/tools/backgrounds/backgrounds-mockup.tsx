"use client";

import Link from "next/link";
import type { Route } from "next";
import {
  type CSSProperties,
  type KeyboardEvent as ReactKeyboardEvent,
  type MouseEvent as ReactMouseEvent,
  type ReactNode,
  type RefObject,
  useCallback,
  useEffect,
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
  FlipHorizontal2,
  FlipVertical2,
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
import { MAX_COLOURS, MIN_COLOURS, type Swatches as SwatchSet, addColour, removeColour, reverseColours, setColour, toggleLock } from "@/features/tools/backgrounds/color/palette";
import { type Credit, creditLine as lineOf, designCredits } from "@/features/tools/backgrounds/credits";
import { type LookId, lookById } from "@/features/tools/backgrounds/looks";
import { EFFECT_GROUPS, EFFECTS, LOOKS } from "@/features/tools/backgrounds/mockup-data";
import {
  type Design,
  type Frame,
  backgroundDesign,
  effectById,
  historyReducer,
  initialHistory,
  palettePatch,
  presetDesign,
  remixDesign,
  shuffledColours,
  sortEffects,
  stackEffect,
} from "@/features/tools/backgrounds/mockup-state";
import { LISTED_HOUSE_PRESETS, WORK_PRESETS, presetById, sameAsPreset, workPreset } from "@/features/tools/backgrounds/presets";
import { type Works, workHref } from "@/features/tools/backgrounds/presets/catalog-work";
import { Group, Option, OptionGroup, Picker, Switcher, usePhone, useWide } from "../picker";
import { ColourPicker } from "./colour-picker";
import { CroppedMedia } from "./cropped-media";
import { EXPORT_DEFAULT, type ExportChoice, ExportActions, ExportKinds, ExportMore, ExportOptions } from "./export-panel";
import { Stage, Still, paletteThumb } from "./stage";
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
// Effect previews all use one full-range, colourful sample so they're easy to compare (and drawn once).
const EFFECT_SAMPLE = { ...presetDesign("night-drive"), effects: [] };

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

/** A preset's name: Inspora's own, or the title of the work it was made after (from the catalog). */
function presetLabel(id: string, works: Works) {
  const preset = presetById(id);
  if (!preset) return "Folio";
  return preset.kind === "house" ? preset.name : (works[preset.post]?.title ?? "a work on Inspora");
}

// Searching the presets matches every word typed, ignoring case and accents, against a preset's name, its shape,
// its group and (for one made after a work) the work's creator.
const fold = (text: string) => text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
const shapeName = (id: string) => LOOKS.find((l) => l.id === id)?.name ?? "";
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

// Saved presets: the designs kept with the toolbar's Save, shown under the presets sidebar's "Saved" tab. The
// mockup keeps them in this browser; the real tool keeps them in the Inspora account (ticket 09).
type SavedPreset = { id: string; name: string; design: Design };
const SAVED_KEY = "inspora.tools.backgrounds.saved";
const NO_SAVED: SavedPreset[] = [];
let savedCache: SavedPreset[] | undefined;
const savedListeners = new Set<() => void>();
const isSavedPreset = (item: unknown): item is SavedPreset => {
  const p = item as SavedPreset | null;
  return typeof p?.id === "string" && typeof p.name === "string" && typeof p.design?.look === "string" && Array.isArray(p.design.cols);
};
function readSaved(): SavedPreset[] {
  if (savedCache) return savedCache;
  try {
    const raw: unknown = JSON.parse(localStorage.getItem(SAVED_KEY) ?? "[]");
    // Kept before ticket 05: Silk was "flow", and the design had no origin (it settles on the next change).
    savedCache = Array.isArray(raw)
      ? raw.filter(isSavedPreset).map((p) => ({ ...p, design: { ...presetDesign(p.design.presetSlug), ...p.design, look: p.design.look === "flow" ? "silk" : p.design.look } }))
      : [];
  } catch {
    savedCache = [];
  }
  return savedCache;
}
function writeSaved(next: SavedPreset[]) {
  savedCache = next;
  try {
    localStorage.setItem(SAVED_KEY, JSON.stringify(next));
  } catch {
    // Storage full or blocked: they stay for this visit.
  }
  savedListeners.forEach((notify) => notify());
}
function subscribeSaved(notify: () => void) {
  const onStorage = (event: StorageEvent) => {
    if (event.key !== SAVED_KEY) return;
    savedCache = undefined;
    notify();
  };
  savedListeners.add(notify);
  window.addEventListener("storage", onStorage);
  return () => {
    savedListeners.delete(notify);
    window.removeEventListener("storage", onStorage);
  };
}
/** What makes two designs look the same (the frame is the working size, not part of the look). */
const designKey = (d: Design) =>
  JSON.stringify([d.presetSlug, d.look, d.cols, d.size, d.warp, d.speed, d.extra, d.effects.map((e) => [e.id, e.a, e.b, e.modes]), d.mirrorX, d.mirrorY, d.centre, d.seed, d.origin?.preset, d.origin?.palette]);
/** A saved design is named after its preset while it keeps the preset's shape, else after its shape: "Aurora", "Aurora 2". */
function savedName(design: Design, saved: SavedPreset[], works: Works) {
  const preset = presetById(design.presetSlug);
  const base = preset && preset.design.look === design.look && (preset.kind === "house" || works[preset.post]) ? presetLabel(preset.id, works) : shapeName(design.look) || "Design";
  const taken = new Set(saved.map((p) => p.name));
  let name = base;
  for (let n = 2; taken.has(name); n++) name = `${base} ${n}`;
  return name;
}
const newId = () => globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random().toString(36).slice(2)}`;
/** After a saved preset goes or comes back: focus its tile (or a neighbour's) once drawn and on screen, else `fallback`. */
function focusSaved(id: string | undefined, fallback: () => HTMLElement | null) {
  requestAnimationFrame(() => {
    const tile = id ? document.querySelector<HTMLElement>(`[data-saved-tile="${id}"]`) : null;
    (tile?.offsetParent ? tile : fallback())?.focus();
  });
}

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

function Slider({ label, value, min = 0, max = 1, step = 0.01, onLive, onCommit }: { label: string; value: number; min?: number; max?: number; step?: number; onLive: (v: number) => void; onCommit: () => void }) {
  // The track fills up to the thumb.
  const fill = { ["--fill" as string]: `${(((value - min) / (max - min)) * 100).toFixed(1)}%` } as CSSProperties;
  return (
    <label className={styles.slider}>
      <span className={styles.sliderLabel}>{label}</span>
      <input type="range" min={min} max={max} step={step} value={value} style={fill} onChange={(e) => onLive(Number(e.target.value))} onPointerUp={onCommit} onKeyUp={onCommit} onBlur={onCommit} />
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

/** A design being tried by hovering over a choice; clicking keeps it. */
type Trial = { name: string; design: Design };
/** A short message at the foot of the screen, sometimes with Undo. */
type Toast = { text: string; undo?: () => void };

export function BackgroundsMockup({ works }: { works: Works }) {
  const [history, dispatch] = useReducer(historyReducer, undefined, initialHistory);
  const design = history.present;
  const phone = usePhone();
  const wide = useWide();
  const apple = useSyncExternalStore(unchanging, isApple, () => true);
  const fullscreenable = useSyncExternalStore(unchanging, canGoFullscreen, () => false);
  const tabs = wide ? SECTIONS.filter((s) => s.id !== "presets") : SECTIONS;
  const [chosen, setSection] = useState<Section | null>(null);
  // The rail's first tab until another is chosen (Shape once the presets have their own sidebar).
  const section: Section = chosen && tabs.some((s) => s.id === chosen) ? chosen : tabs[0].id;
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
  const [exportChoice, setExportChoice] = useState<ExportChoice>(EXPORT_DEFAULT);
  const [presetsView, setPresetsView] = useState<"inspora" | "saved">("inspora");
  const saved = useSyncExternalStore(subscribeSaved, readSaved, () => NO_SAVED);
  const [viewOriginal, setViewOriginal] = useState(false);
  const [activeColour, setActiveColour] = useState<number | null>(null);
  const [openEffect, setOpenEffect] = useState<string | null>(null);
  const [followPointer, setFollowPointer] = useState(() => typeof window !== "undefined" && localStorage.getItem("inspora.tools.followPointer") === "1");
  // The toast keeps its words while it fades out; `toastShown` says whether it's up.
  const [toast, setToast] = useState<Toast | null>(null);
  const [toastShown, setToastShown] = useState(false);
  const [custom, setCustom] = useState({ w: "1600", h: "900" });
  const imageInput = useRef<HTMLInputElement>(null);
  const swatchRow = useRef<HTMLDivElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const libraryTrigger = useRef<HTMLButtonElement>(null);
  const frameTrigger = useRef<HTMLButtonElement>(null);
  const shapeTrigger = useRef<HTMLButtonElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const saveButton = useRef<HTMLButtonElement>(null);
  const toastRef = useRef<HTMLDivElement>(null);
  const trialTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const idleTimer = useRef<ReturnType<typeof setTimeout>>(undefined);

  // Hovering a choice tries it on the stage after a beat (so sweeping across tiles doesn't flicker).
  const tryOn = useCallback((name: string, next: Design) => {
    clearTimeout(trialTimer.current);
    trialTimer.current = setTimeout(() => setTrial({ name, design: next }), 60);
  }, []);
  const endTrial = useCallback(() => {
    clearTimeout(trialTimer.current);
    setTrial(null);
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
  const inert = useCallback((what: string) => say(`Mockup: ${what} isn't wired up yet.`), [say]);
  const closeFrame = useCallback(() => setFrameOpen(false), []);
  const closeShape = useCallback(() => {
    setShapeOpen(false);
    endTrial();
  }, [endTrial]);
  const togglePlay = useCallback(() => setPlaying((choice) => !(choice ?? !window.matchMedia(REDUCED).matches)), []);

  useEffect(() => {
    if (!toast || !toastShown) return;
    // A toast you can undo from stays long enough to reach it.
    const t = setTimeout(() => setToastShown(false), toast.undo ? 5000 : 2600);
    return () => clearTimeout(t);
  }, [toast, toastShown]);

  // Save keeps the design under the presets sidebar's "Saved" tab; the bookmark fills while what's on the stage is
  // saved, and pressing it then takes it out again (with Undo), as saving a post does on Inspora.
  const savedMatch = useMemo(() => {
    const key = designKey(design);
    return saved.find((p) => designKey(p.design) === key);
  }, [design, saved]);
  const saveDesign = useCallback(() => {
    if (savedMatch) return say(`Already saved as “${savedMatch.name}”`);
    const item: SavedPreset = { id: newId(), name: savedName(design, saved, works), design: { ...design } };
    writeSaved([item, ...saved]);
    say(`Saved as “${item.name}”`);
  }, [design, saved, savedMatch, say, works]);
  const removeSaved = useCallback((item: SavedPreset) => {
    const index = saved.findIndex((p) => p.id === item.id);
    writeSaved(saved.filter((p) => p.id !== item.id));
    showToast({
      text: `Removed “${item.name}”`,
      undo: () => {
        const fromToast = toastRef.current?.contains(document.activeElement) ?? false;
        const now = readSaved().filter((p) => p.id !== item.id);
        writeSaved([...now.slice(0, index), item, ...now.slice(index)]);
        showToast({ text: `Restored “${item.name}”` });
        // Undo goes with the toast, so its focus moves to the restored preset (or back to the bookmark).
        if (fromToast) focusSaved(item.id, () => saveButton.current);
      },
    });
  }, [saved, showToast]);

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
        if (key === "r") shuffle();
        else if (key === "/" && searchRef.current?.offsetParent) {
          // "/" jumps to the presets search, while it's on screen.
          event.preventDefault();
          searchRef.current.focus();
        } else if (key === "f" && canGoFullscreen()) {
          event.preventDefault();
          toggleFullscreen();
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

  // The works credited come from the catalog: a preset or palette whose work isn't public isn't offered.
  const presetGroupsAll = useMemo(() => presetGroupsFor(works), [works]);
  const presetCount = presetGroupsAll.reduce((n, g) => n + g.items.length, 0);
  const palettes = useMemo(() => ARCHIVE_PALETTES.filter((p) => works[p.post]), [works]);
  const credits = useMemo(() => designCredits(backgroundDesign(design), design.origin, works), [design, works]);
  const look = LOOKS.find((l) => l.id === design.look) ?? LOOKS[0];
  const startedFrom = presetById(design.presetSlug);
  const edited = !startedFrom || !sameAsPreset(backgroundDesign(design), startedFrom);
  const creditLine = lineOf(credits);
  // "View original" while the design is still after a work: its clip or picture, zoomed to the matched crop.
  const after = workPreset(design.origin.preset);
  const originalCredit = after && credits.find((c) => c.post === after.post && (c.kind === "After" || c.kind === "Started from"));
  const work = originalCredit ? works[originalCredit.post] : undefined;
  const original = work?.media ?? undefined;
  const originalThumb = original?.poster ?? (original?.type === "image" ? original.src : undefined);
  const shapeCredit: Credit | undefined = credits.find((c) => c.kind === "Shape after");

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

  const choosePreset = (slug: string) => {
    edit({ ...presetDesign(slug, design) });
    setViewOriginal(false);
    setActiveColour(null);
  };
  const lookPatch = (id: string): Partial<Design> => ({ look: id, extra: LOOKS.find((l) => l.id === id)?.extra?.value ?? 0.5 });
  // A palette from an Inspora work replaces the colours (and their locks); its work is credited while they stay.
  const applyPalette = (palette: ArchivePalette) => {
    edit(palettePatch(palette, design));
    setActiveColour(null);
  };
  // The swatches: add, remove, reverse, lock and pick keep each lock with its colour.
  const swatchSet: SwatchSet = { colours: design.cols, locks: design.locks };
  const editSwatches = (next: SwatchSet) => edit({ cols: [...next.colours], locks: [...next.locks] });
  // A visit to a colour in the picker is one step, landed when the picker closes; Escape drops it, and a colour
  // just added with it.
  const pick = (next: SwatchSet) => {
    endTrial();
    dispatch({ type: "pick", patch: { cols: [...next.colours], locks: [...next.locks] } });
  };
  const openColour = (index: number | null) => {
    commit();
    setActiveColour(index);
  };
  const addAndOpen = () => {
    commit();
    pick(addColour(swatchSet));
    setActiveColour(design.cols.length);
  };
  const cancelColour = (index: number) => {
    dispatch({ type: "cancel" });
    setActiveColour(null);
    // Back to its swatch; a colour just added is gone, and + has its place.
    requestAnimationFrame(() => swatchRow.current?.querySelectorAll("button")[index]?.focus());
  };
  const effectsWith = (id: string) => {
    const has = design.effects.some((e) => e.id === id);
    return has ? design.effects.filter((e) => e.id !== id) : sortEffects([...design.effects, stackEffect(id)]);
  };
  const toggleEffect = (id: string) => {
    const has = design.effects.some((e) => e.id === id);
    edit({ effects: effectsWith(id) });
    if (!has) setOpenEffect(null);
  };
  const setEffect = (id: string, patch: Partial<Design["effects"][number]>, live?: boolean) =>
    edit({ effects: design.effects.map((e) => (e.id === id ? { ...e, ...patch } : e)) }, live);

  const panelShown = phone || panelOpen;
  const hidePanel = () => setPanelOpen(false);
  const openSection = (id: Section) => {
    setSection(id);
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
  };

  // Shape previews show each shape at its defaults in its own colours (hovering tries it in yours).
  const shapeSample: Design = { ...design, effects: [], size: 1, warp: 0.4, seed: 0, centre: [0, 0], mirrorX: false, mirrorY: false };
  const firstFocusable = <T,>(items: T[], selected: (item: T) => boolean) => {
    const i = items.findIndex(selected);
    return i < 0 ? 0 : i;
  };
  const moved = design.centre[0] !== 0 || design.centre[1] !== 0;

  // The presets, in their sidebar on wide screens (else under the rail's Presets tab), filtered by the search.
  // Every preset stays mounted while searching, so its preview is drawn once; the ones that don't match hide.
  const words = fold(query).split(/\s+/).filter(Boolean);
  const searching = words.length > 0;
  const presetGroups = presetGroupsAll.map((group) => {
    const shown = searching ? group.items.filter((p) => words.every((w) => p.find.includes(w))) : group.items;
    return { ...group, shown, tabStop: shown[firstFocusable(shown, (x) => x.slug === design.presetSlug)]?.slug };
  });
  const found = presetGroups.reduce((n, g) => n + g.shown.length, 0);
  const savedShown = searching ? saved.filter((p) => words.every((w) => fold(`${p.name} ${shapeName(p.design.look)}`).includes(w))) : saved;
  const noMatch = (what: string) => (
    <div className={styles.empty}>
      <p>No {what} match “{query.trim()}”.</p>
      <button type="button" className={styles.textButton} onClick={() => { setQuery(""); searchRef.current?.focus(); }}>Clear search</button>
    </div>
  );
  const presetList = (
    <>
      {presetGroups.map((group) => (
        <OptionGroup key={group.label} label={group.label} count={group.shown.length} columns="small" forceOpen={searching} hidden={!group.shown.length} onPreviewEnd={endTrial}>
          {group.items.map((p) => (
            <Option
              key={p.slug}
              label={p.by ? `${p.title}, after ${p.by}` : p.title}
              selected={design.presetSlug === p.slug}
              focusable={p.slug === group.tabStop}
              hidden={!group.shown.includes(p)}
              onPreview={() => tryOn(p.title, presetDesign(p.slug, design))}
              onSelect={() => choosePreset(p.slug)}
            >
              <Still design={presetDesign(p.slug)} className={styles.tileThumb} width={160} height={112} />
              <span className={styles.tileName}>{p.title}</span>
              {p.by ? <span className={styles.tileMeta}>{p.by}</span> : null}
            </Option>
          ))}
        </OptionGroup>
      ))}
      {searching && !found ? noMatch("presets") : null}
    </>
  );
  // Saved presets: newest first, tried by hovering and kept by clicking, like the others; × takes one out (with Undo).
  const savedList = saved.length ? (
    <>
      <ul className={styles.savedGrid} aria-label="Saved presets" onPointerLeave={endTrial}>
        {saved.map((item) => (
          <li key={item.id} hidden={!savedShown.includes(item)}>
            <button
              type="button"
              className={styles.savedTile}
              data-saved-tile={item.id}
              aria-current={item === savedMatch || undefined}
              onClick={() => loadSaved(item)}
              onPointerEnter={(event) => event.pointerType === "mouse" && tryOn(item.name, { ...item.design, frame: design.frame })}
            >
              <Still design={item.design} className={styles.tileThumb} width={160} height={112} />
              <span className={styles.tileName}>{item.name}</span>
            </button>
            <button
              type="button"
              className={styles.savedRemove}
              aria-label={`Remove ${item.name}`}
              onClick={(event) => {
                // The focus moves on to the preset that takes its place (or the one before, or the Saved tab).
                const hadFocus = event.currentTarget === document.activeElement;
                const at = savedShown.indexOf(item);
                const next = savedShown[at + 1] ?? savedShown[at - 1];
                removeSaved(item);
                if (hadFocus) focusSaved(next?.id, () => document.getElementById("presets-view-saved"));
              }}
            >
              <X size={12} strokeWidth={2.25} aria-hidden="true" />
            </button>
          </li>
        ))}
      </ul>
      {searching && !savedShown.length ? noMatch("saved presets") : null}
    </>
  ) : (
    <div className={styles.savedEmpty}>
      <span className={styles.savedEmptyIcon}><Bookmark size={18} strokeWidth={1.75} aria-hidden="true" /></span>
      <p><b>No saved presets yet</b>Designs you save with the bookmark in the toolbar show up here.</p>
      <button type="button" className={styles.secondary} onClick={saveDesign}>Save this design</button>
    </div>
  );
  // Inspora's presets or your saved ones, then the search, kept at the top while the presets scroll.
  const presetsTop = (
    <div className={styles.pinned}>
      <Switcher
        id="presets-view"
        label="Presets to show"
        value={presetsView}
        onChange={(view) => { endTrial(); setPresetsView(view); }}
        options={[{ value: "inspora", label: "Inspora" }, { value: "saved", label: "Saved", count: saved.length }]}
      />
      {presetsView === "inspora" || saved.length ? (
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

  // The Shape tab starts with this menu of every shape; it stays put while the settings below it scroll.
  const shapeMenu = (
    <div className={styles.pinned}>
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
        <OptionGroup label={phone ? `${LOOKS.length} shapes` : `${LOOKS.length} shapes · hover to try one`} columns="menu" onPreviewEnd={endTrial}>
          {LOOKS.map((l, i) => {
            const form = lookById(l.id as LookId).shapeAfter;
            const after = form ? (works[form.post]?.creator.name ?? form.creator.name) : undefined;
            return (
              <Option
                key={l.id}
                label={`${l.name}${after ? `, after ${after}` : ""}: ${l.about}`}
                selected={design.look === l.id}
                focusable={i === firstFocusable(LOOKS, (x) => x.id === design.look)}
                onPreview={() => tryOn(l.name, { ...design, ...lookPatch(l.id) })}
                onSelect={() => {
                  edit(lookPatch(l.id));
                  setShapeOpen(false);
                  shapeTrigger.current?.focus();
                }}
              >
                <Still design={{ ...shapeSample, look: l.id, cols: l.cols ?? design.cols, extra: l.extra?.value ?? 0.5 }} className={styles.menuThumb} width={112} height={80} />
                <span className={styles.menuText}>
                  <b>{l.name}</b>
                  <span>{l.about}</span>
                  {after ? <small>Shape after {after}</small> : null}
                </span>
                <Check size={16} className={styles.menuCheck} aria-hidden="true" />
              </Option>
            );
          })}
        </OptionGroup>
      </Picker>
    </div>
  );

  const body: Record<Section, ReactNode> = {
    presets: presetsBody,
    shape: (
      <>
        {look.cols && look.cols.join() !== design.cols.join() ? (
          <div className={styles.offer}>
            <Swatches cols={look.cols} small />
            <span>{look.name}’s own colours</span>
            <button type="button" className={styles.textButton} onClick={() => edit({ cols: [...look.cols!], locks: look.cols!.map(() => false) })}>Use</button>
          </div>
        ) : null}
        <Group
          title="Adjust"
          action={
            <button type="button" className={styles.headAction} aria-label="Rearrange: the same shape, moved around" onClick={(e) => { turnIcon(e, 360); edit({ seed: (design.seed + 1) % 32 }); }}>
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
            <button type="button" className={styles.headAction} disabled={!moved} onClick={() => edit({ centre: [0, 0] })}>
              <LocateFixed size={14} aria-hidden="true" />Reset centre
            </button>
          }
        >
          <div className={styles.field}>
            <span className={styles.fieldLabel}>Mirror</span>
            <div className={styles.segmented}>
              {/* Lucide names these icons after the axis they flip across: the left–right mirror is its "vertical" one. */}
              <button type="button" aria-pressed={design.mirrorX} onClick={() => edit({ mirrorX: !design.mirrorX })}><FlipVertical2 size={14} aria-hidden="true" />Left–right</button>
              <button type="button" aria-pressed={design.mirrorY} onClick={() => edit({ mirrorY: !design.mirrorY })}><FlipHorizontal2 size={14} aria-hidden="true" />Top–bottom</button>
            </div>
          </div>
          <hr className={styles.groupRule} />
          <label className={styles.switchRow}>
            <span>Follow the pointer<small>Kept on this device, not in the design.</small></span>
            <span className={styles.switch}>
              <input type="checkbox" role="switch" checked={followPointer} onChange={(e) => { setFollowPointer(e.target.checked); localStorage.setItem("inspora.tools.followPointer", e.target.checked ? "1" : "0"); }} />
              <i aria-hidden="true" />
            </span>
          </label>
        </Group>
        <p className={styles.note}>Drag the picture to move its centre, or focus the centre and use the arrow keys.</p>
        {shapeCredit ? (
          <p className={styles.note}>
            Shape after {shapeCredit.href ? <Link href={shapeCredit.href as Route}>{shapeCredit.title}</Link> : shapeCredit.title} by {shapeCredit.creator.name}
          </p>
        ) : null}
      </>
    ),
    colours: (
      <>
        <Group title="Your colours">
          <div
            ref={swatchRow}
            className={styles.swatchRow}
            role="group"
            aria-label="Colours"
            onKeyDown={(event) => {
              if (event.key !== "Escape" || activeColour === null) return;
              event.preventDefault();
              cancelColour(activeColour);
            }}
          >
            {design.cols.map((col, i) => (
              <button
                key={i}
                type="button"
                className={styles.swatch}
                style={{ background: col }}
                aria-label={`Colour ${i + 1}, ${col}${design.locks[i] ? ", locked" : ""}`}
                aria-expanded={activeColour === i}
                data-locked={design.locks[i] || undefined}
                onClick={() => openColour(activeColour === i ? null : i)}
              />
            ))}
            {design.cols.length < MAX_COLOURS ? (
              <button type="button" className={`${styles.swatch} ${styles.addSwatch}`} aria-label="Add a colour" onClick={addAndOpen}>
                <Plus size={16} aria-hidden="true" />
              </button>
            ) : null}
          </div>
          {activeColour !== null && design.cols[activeColour] ? (
            <ColourPicker
              colour={design.cols[activeColour]}
              onLive={(hex) => pick(setColour(swatchSet, activeColour, hex))}
              onCancel={() => cancelColour(activeColour)}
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
                disabled={design.cols.length <= MIN_COLOURS}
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
            <input
              ref={imageInput}
              type="file"
              accept="image/*"
              hidden
              onChange={async (event) => {
                const file = event.target.files?.[0];
                event.target.value = "";
                if (!file) return;
                // Read here, on this device: the picture is never uploaded.
                try {
                  const cols = await paletteFromImage(file);
                  edit({ cols, locks: cols.map(() => false) });
                  setActiveColour(null);
                  say("Colours taken from your image. It never left this device.");
                } catch (error) {
                  say(error instanceof ImagePaletteError ? IMAGE_TROUBLE[error.reason] : IMAGE_TROUBLE.unreadable);
                }
              }}
            />
          </div>
        </Group>
        <OptionGroup label="From works on Inspora" count={palettes.length} columns="palettes" hidden={!palettes.length} onPreviewEnd={endTrial}>
          {palettes.map((p, i) => {
            const from = works[p.post];
            return (
              <Option
                key={p.post}
                label={`${from.title}, colours by @${from.creator.username}`}
                selected={design.origin.palette === p.post}
                focusable={i === firstFocusable(palettes, (x) => x.post === design.origin.palette)}
                onPreview={() => tryOn(`${from.title}’s colours`, { ...design, ...palettePatch(p, design) })}
                onSelect={() => applyPalette(p)}
              >
                <span className={styles.paletteStrip}>{p.colours.map((c, k) => <i key={k} style={{ background: c }} />)}</span>
                <span className={styles.tileName}>{from.title}</span>
                <span className={styles.tileMeta}>@{from.creator.username}</span>
              </Option>
            );
          })}
        </OptionGroup>
      </>
    ),
    effects: (
      <>
        <Group title="Your effects">
          {design.effects.length ? (
            <ol className={styles.effectList} aria-label="Effects, in the order they apply">
              {design.effects.map((stacked) => {
                const effect = effectById(stacked.id);
                const expanded = openEffect === stacked.id;
                return (
                  <li key={stacked.id}>
                    <div className={styles.effectHead}>
                      <b>{effect.name}</b>
                      <span>{effect.group}</span>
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
                            <div className={styles.segmented} role="radiogroup" aria-label={mode.label} data-count={mode.options.length}>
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
          ) : (
            <p className={styles.note}>No effects yet. Pick any below; they stack in a fixed order, and a second pick removes one.</p>
          )}
        </Group>
        {EFFECT_GROUPS.map((group) => {
          const items = EFFECTS.filter((e) => e.group === group);
          return (
            <OptionGroup key={group} label={group} count={items.length} columns="small" multiple onPreviewEnd={endTrial}>
              {items.map((e, i) => (
                <Option
                  key={e.id}
                  label={e.name}
                  selected={design.effects.some((s) => s.id === e.id)}
                  focusable={i === 0}
                  onPreview={() => tryOn(design.effects.some((s) => s.id === e.id) ? `without ${e.name}` : e.name, { ...design, effects: effectsWith(e.id) })}
                  onSelect={() => toggleEffect(e.id)}
                >
                  <Still design={{ ...EFFECT_SAMPLE, effects: [stackEffect(e.id)] }} className={styles.tileThumb} width={160} height={112} />
                  <span className={styles.tileName}>{e.name}</span>
                </Option>
              ))}
            </OptionGroup>
          );
        })}
        <p className={styles.note}>Previews share one sample so they’re easy to compare. The mockup draws simple stand-ins.</p>
      </>
    ),
    export: (
      <>
        <ExportOptions design={design} credits={creditLine} choice={exportChoice} onChange={setExportChoice} />
        {/* Phones pin only the main action, so the short panel keeps room for the choices; the rest follow them. */}
        {phone ? <ExportMore choice={exportChoice} onInert={inert} /> : null}
      </>
    ),
  };

  const pickFrame = (frame: Frame) => {
    edit({ frame });
    setFrameOpen(false);
    frameTrigger.current?.focus();
  };
  const frameOption = ([frame, name, use]: [Frame, string, string]) => (
    <button key={frame} type="button" role="radio" aria-checked={design.frame === frame} tabIndex={design.frame === frame || (frame === "fill" && !FRAMES.concat(PLACEMENTS).some(([f]) => f === design.frame)) ? 0 : -1} onClick={() => pickFrame(frame)}>
      <span className={styles.glyphBox}><FrameGlyph frame={frame} /></span>
      <span className={styles.frameText}>{name}<small>{use}</small></span>
    </button>
  );
  const keys = apple ? { undo: "⌘Z", redo: "⇧⌘Z", save: "⌘S" } : { undo: "Ctrl+Z", redo: "Ctrl+Shift+Z", save: "Ctrl+S" };

  return (
    <div
      className={styles.editor}
      data-phone={phone || undefined}
      data-wide={wide || undefined}
      data-library-hidden={(wide && !libraryOpen) || undefined}
      data-panel-hidden={!panelShown || undefined}
      data-exporting={section === "export" || undefined}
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
          <button type="button" className={styles.toolButton} data-icon aria-label="Undo" aria-keyshortcuts={apple ? "Meta+Z" : "Control+Z"} data-tip={`Undo · ${keys.undo}`} data-tip-side="bottom-start" disabled={!history.past.length && !history.draftBase && !history.colourBase} onClick={() => step("undo")}><Undo2 size={16} strokeWidth={1.75} aria-hidden="true" /></button>
          <button type="button" className={styles.toolButton} data-icon aria-label="Redo" aria-keyshortcuts={apple ? "Shift+Meta+Z" : "Control+Shift+Z"} data-tip={`Redo · ${keys.redo}`} data-tip-side="bottom-start" disabled={!history.future.length || history.draftBase !== null || history.colourBase !== null} onClick={() => step("redo")}><Redo2 size={16} strokeWidth={1.75} aria-hidden="true" /></button>
        </div>
        <div className={styles.toolMiddle}>
          <button ref={frameTrigger} type="button" className={styles.toolButton} aria-haspopup="dialog" aria-expanded={frameOpen} aria-label={`Frame: ${frameName(design.frame)}`} onClick={() => setFrameOpen(!frameOpen)}>
            <span className={styles.glyphBox}><FrameGlyph frame={design.frame} /></span>{frameName(design.frame)}<ChevronDown size={14} aria-hidden="true" />
          </button>
          <Picker open={frameOpen} onClose={closeFrame} title="Frame" description="Export sizes follow the frame." className={styles.popFrame} returnFocus={frameTrigger} bare>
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
        <div className={styles.toolGroup} data-end>
          <button type="button" className={styles.toolButton} data-icon aria-label="Remix: a new shape, colours and effects" data-tip="Remix: a new shape, colours and effects" data-tip-side="bottom-end" onClick={(e) => { turnIcon(e, 144); edit(remixDesign(design, palettes)); setActiveColour(null); }}><Sparkles size={16} strokeWidth={1.75} aria-hidden="true" /></button>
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
        <div ref={stageRef} className={styles.stageWrap} data-idle={(fullscreen && idle) || undefined} onPointerMove={fullscreen ? wake : undefined}>
          <Stage
            design={trial?.design ?? design}
            playing={playing}
            live={history.draftBase !== null || history.colourBase !== null}
            onCentre={(centre) => edit({ centre }, true)}
            onCentreCommit={commit}
          />
          {trial && !fullscreen ? (
            <p className={styles.trying} aria-hidden="true">Trying <b>{trial.name}</b><span>Click to keep it</span></p>
          ) : null}
          {viewOriginal && work && after ? (
            <div className={styles.original} style={paletteThumb([...after.design.colours])}>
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
            {edited ? `Edited from ${presetLabel(design.presetSlug, works)}` : presetLabel(design.presetSlug, works)}{creditLine ? `. ${creditLine}` : ""}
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
            onClick={() => chooseSection(id)}
          >
            <span className={styles.railIcon}><Icon size={18} strokeWidth={1.75} aria-hidden="true" /></span>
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
        {section === "presets" ? presetsTop : null}
        {section === "shape" ? shapeMenu : null}
        {section === "export" ? (
          <div className={styles.pinned}>
            <ExportKinds value={exportChoice.kind} onChange={(kind) => setExportChoice({ ...exportChoice, kind })} />
          </div>
        ) : null}
        <div ref={scrollFade} className={styles.sections}>
          {section === "export" ? (
            <div key={`export-${exportChoice.kind}`} id={`export-kind-${exportChoice.kind}-panel`} role="tabpanel" aria-labelledby={`export-kind-${exportChoice.kind}`} className={styles.sectionBody}>
              {body.export}
            </div>
          ) : (
            <div key={section} className={styles.sectionBody}>{body[section]}</div>
          )}
        </div>
        {section === "export" ? <ExportActions design={design} choice={exportChoice} onInert={inert} more={!phone} /> : null}
      </section>

      {/* The toast is announced from here; the pill below keeps its words while it fades out, and can't be reached once gone. */}
      <p className={styles.srOnly} role="status">{toastShown ? toast?.text : ""}</p>
      <div ref={toastRef} className={styles.toast} data-show={toastShown || undefined} inert={!toastShown}>
        <span aria-hidden="true">{toast?.text}</span>
        {toast?.undo ? <button type="button" onClick={toast.undo}>Undo</button> : null}
      </div>
    </div>
  );
}
