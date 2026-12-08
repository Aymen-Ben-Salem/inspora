"use client";

import {
  type CSSProperties,
  type DragEvent as ReactDragEvent,
  type KeyboardEvent as ReactKeyboardEvent,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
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
  Bookmark,
  ChevronDown,
  Columns2,
  Download,
  Image as ImageIcon,
  Keyboard,
  LayoutGrid,
  LocateFixed,
  Maximize,
  Minimize,
  Palette,
  PanelLeftClose,
  PanelLeftOpen,
  PanelRightClose,
  Redo2,
  Shuffle,
  SlidersHorizontal,
  Sparkles,
  Type,
  Undo2,
  WandSparkles,
} from "lucide-react";
import { ARCHIVE_PALETTES } from "@/features/tools/backgrounds/color/archive-palettes";
import { shuffleColours } from "@/features/tools/backgrounds/color/shuffle";
import type { Works } from "@/features/tools/backgrounds/presets/catalog-work";
import {
  type Design,
  type Frame,
  type Framing,
  type Layer,
  type LayerSource,
  type Mask,
  type PictureRef,
  CENTRED,
  FRAMES,
  MAX_LAYERS,
  SPLITS,
  addPreset,
  addText,
  clampFraming,
  frameName,
  frameRatio,
  initialDesign,
  newId,
  presetLayer,
  removeText,
  splitParts,
  swapPreset,
  toggleSource,
  updateLayer,
  updateText,
} from "@/features/tools/effects/design";
import { type HistoryAction, canRedo, canUndo, historyReducer, startHistory } from "@/features/tools/effects/history";
import { OPENING_IMAGE, libraryUrl } from "@/features/tools/effects/library";
import { presetById } from "@/features/tools/effects/presets";
import { readDesign } from "@/features/tools/effects/stored";
import { effectById } from "@/features/tools/effects/table";
import { Option, OptionGroup, OWN_DISABLED_STATE, Picker, usePhone, useWide } from "../picker";
import styles from "../tools.module.css";
import { AdjustPanel } from "./adjust-panel";
import { assignRoles, shownRoles, ColoursPanel } from "./colours-panel";
import { scrollFade } from "./controls";
import type { EditorApi } from "./editor-api";
import { EXPORT_DEFAULT, type ExportChoice, ExportActions, ExportKinds, ExportMore, ExportOptions, codeText, exportSummary, imageFormat, promptText } from "./export-panel";
import { ImagePanel, LibrarySheet, MAX_OWN, ViewAllFoot } from "./image-panel";
import { type OwnImage, Tile, loadImage, pictureSource, usePicture } from "./pictures";
import { PresetViewer, type SavedDesign, designKey, layerName, presetItems, savedName, useSavedDesigns } from "./presets-panel";
import { pictureColours } from "./render";
import { type SidebarView, useSidebar } from "./sidebar";
import { Stage, type StageTool } from "./stage";
import { remix, remixPresets, variations } from "./takes";
import { TextPanel } from "./text-panel";
import fx from "./effects.module.css";

// The Image Effects editor, as a clickable mockup (ticket 01): the real layout, controls, undo and redo and effect
// data, drawn by a stand-in renderer. Ticket 02 shares what it has in common with Moving Backgrounds' editor.

type Section = "effects" | "image" | "adjust" | "colours" | "text" | "export";
// From 1200px the effects have their own sidebar on the left, so the rail starts at Image. Export is the last tab.
const SECTIONS: { id: Section; label: string; icon: LucideIcon }[] = [
  { id: "effects", label: "Effects", icon: LayoutGrid },
  { id: "image", label: "Image", icon: ImageIcon },
  { id: "adjust", label: "Adjust", icon: SlidersHorizontal },
  { id: "colours", label: "Colours", icon: Palette },
  { id: "text", label: "Text", icon: Type },
  { id: "export", label: "Export", icon: Download },
];
const MAX_LAYERS_SAID = `Up to ${MAX_LAYERS} layers.`;
/** How long a layer just added from the sidebar keeps its ring in Adjust. */
const FRESH_MS = 3000;

/** A design being tried by hovering over a choice; clicking keeps it. `without`: the choice is in, and comes out. */
type Trial = { name: string; design: Design; without?: boolean };
/** A short message at the foot of the screen, sometimes with Undo. */
type Toast = { text: string; undo?: () => void };
const toastMs = (toast: Toast) => Math.max(toast.undo ? 5000 : 2600, 1800 + 55 * toast.text.length);
/** Hovering tries a choice after this long; once trying, the next one at once. Leaving ends the try after a beat. */
const TRY_AFTER_MS = 120;
const TRY_END_MS = 80;
const FRAME_TOOL: StageTool = { kind: "frame" };
const ACCEPTED = ["image/png", "image/jpeg", "image/webp", "image/gif", "image/avif"];
const MAX_BYTES = 40 * 1024 * 1024;

const unchanging = () => () => {};
const isApple = () => /Mac|iPhone|iPad|iPod/.test(navigator.platform || navigator.userAgent);
type FullscreenDocument = Document & { webkitFullscreenEnabled?: boolean; webkitFullscreenElement?: Element | null; webkitExitFullscreen?: () => void };
type FullscreenTarget = HTMLElement & { webkitRequestFullscreen?: () => void };
const fullscreenNode = () => document.fullscreenElement ?? (document as FullscreenDocument).webkitFullscreenElement ?? null;
const canGoFullscreen = () => Boolean(document.fullscreenEnabled || (document as FullscreenDocument).webkitFullscreenEnabled);

/** A one-off turn of a button's icon, so a press feels answered (skipped with reduced motion). */
function turnIcon(event: ReactMouseEvent<HTMLElement>, degrees: number) {
  if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  event.currentTarget.querySelector("svg")?.animate([{ transform: "rotate(0)" }, { transform: `rotate(${degrees}deg)` }], { duration: 420, easing: "cubic-bezier(0.22, 1, 0.36, 1)" });
}

// ---------- small lists kept in this browser: favourite and recent effects ----------
function storedList(key: string, max: number) {
  const listeners = new Set<() => void>();
  let cache: { raw: string | null; list: string[] } = { raw: null, list: [] };
  const read = () => {
    const raw = window.localStorage.getItem(key);
    if (raw !== cache.raw) {
      let list: string[] = [];
      try {
        const value: unknown = JSON.parse(raw ?? "[]");
        list = Array.isArray(value) ? value.filter((id): id is string => typeof id === "string" && Boolean(effectById(id))).slice(0, max) : [];
      } catch {
        list = [];
      }
      cache = { raw, list };
    }
    return cache.list;
  };
  const write = (list: readonly string[]) => {
    try {
      window.localStorage.setItem(key, JSON.stringify(list.slice(0, max)));
    } catch {
      // kept for this visit only
    }
    for (const listener of listeners) listener();
  };
  const subscribe = (notify: () => void) => {
    listeners.add(notify);
    return () => listeners.delete(notify);
  };
  return { read, write, subscribe };
}
const FAVOURITES = storedList("inspora.effects.favourites.v1", 80);
const RECENT = storedList("inspora.effects.recent.v1", 12);
const NO_IDS: string[] = [];
const DRAFT_KEY = "inspora.effects.draft.v1";

// ---------- frames ----------
/** A small outline in the frame's proportions; Split for X shows its parts. */
function FrameGlyph({ frame, picture }: { frame: Frame; picture: { w: number; h: number } }) {
  const parts = splitParts(frame);
  if (parts) {
    return (
      <span className={fx.splitGlyph} aria-hidden="true">
        {Array.from({ length: parts }, (_, i) => <i key={i} className={styles.glyph} />)}
      </span>
    );
  }
  const r = frame === "fill" ? 18 / 13 : (frameRatio(frame, picture) ?? 1);
  const size = r >= 22 / 16 ? [22, Math.max(6, 22 / r)] : [Math.max(6, 16 * r), 16];
  return <i className={styles.glyph} data-frame={frame === "fill" ? "fill" : undefined} style={{ width: size[0], height: size[1] }} aria-hidden="true" />;
}

/** Arrow keys move through the frame menu's choices without choosing; Enter or a click chooses. */
function moveRadio(event: ReactKeyboardEvent<HTMLElement>) {
  const radios = [...event.currentTarget.querySelectorAll<HTMLElement>('[role="radio"]')];
  const index = radios.indexOf(document.activeElement as HTMLElement);
  if (index < 0) return;
  const step = { ArrowDown: 1, ArrowRight: 1, ArrowUp: -1, ArrowLeft: -1, Home: -radios.length, End: radios.length }[event.key];
  if (!step) return;
  event.preventDefault();
  const next = radios[Math.max(0, Math.min(radios.length - 1, index + step))];
  radios.forEach((r) => (r.tabIndex = r === next ? 0 : -1));
  next.focus();
}

// ---------- credits ----------
type Credit = { kind: "After" | "Started from" | "Colours from"; post: string; text: string };
const sameLook = (a: Layer, b: Layer) => a.effect === b.effect && JSON.stringify(a.values) === JSON.stringify(b.values) && JSON.stringify(a.tone) === JSON.stringify(b.tone);
/**
 * The works a design credits: each preset a layer came from, top layer first (After while the layer keeps the
 * preset's look, else Started from), and the palette it took.
 */
function creditsOf(design: Design, works: Works): Credit[] {
  const credits: Credit[] = [];
  for (const layer of [...design.layers].reverse()) {
    const preset = presetById(layer.preset);
    if (preset?.kind !== "work" || !works[preset.post] || credits.some((c) => c.post === preset.post)) continue;
    const work = works[preset.post];
    const kind = sameLook(layer, presetLayer(preset)) ? "After" : "Started from";
    credits.push({ kind, post: preset.post, text: `${kind} ${work.title} by ${work.creator.name}` });
  }
  const palette = design.origin.palette;
  if (palette && works[palette]) credits.push({ kind: "Colours from", post: palette, text: `Colours from ${works[palette].title} by ${works[palette].creator.name}` });
  return credits;
}

/** The keyboard help sheet's rows. */
function keyRows(apple: boolean): { title: string; rows: [string, string][] }[] {
  const mod = apple ? "⌘" : "Ctrl+";
  const shift = apple ? "⇧" : "Shift+";
  return [
    { title: "Design", rows: [[`${mod}Z`, "Undo"], [apple ? "⇧⌘Z" : "Ctrl+Shift+Z", "Redo"], [`${mod}S`, "Save"], ["T", "Add text"], ["R", "Shuffle colours"], ["V", "Variations"]] },
    { title: "Picture", rows: [["Hold C", "Compare with your picture"], ["F", "Full screen"], ["0", "Centre the picture"], ["← →", "Previous or next preset"], ["/", "Search the sidebar"]] },
    { title: "Text blocks and layers", rows: [["Arrows", `Nudge a text block, ${shift}arrows for 10`], ["Enter", "Edit a text block’s words"], ["Delete", "Delete the chosen text block"], [apple ? "⌥↑ ⌥↓" : "Alt+↑ Alt+↓", "Move the focused layer"], ["F", "On an effect: favourite it"]] },
    { title: "Menus", rows: [["Esc", "Close a menu"], ["?", "This sheet"]] },
  ];
}

type Props = { works: Works; media: string };

export function EffectsEditor({ works, media }: Props) {
  const [steps, dispatch] = useReducer(historyReducer<Design>, null, () => startHistory(initialDesign()));
  const design = steps.present;
  const latest = useRef(design);
  useLayoutEffect(() => {
    latest.current = design;
  });
  const phone = usePhone();
  const wide = useWide();
  const apple = useSyncExternalStore(unchanging, isApple, () => true);
  const fullscreenable = useSyncExternalStore(unchanging, canGoFullscreen, () => false);
  const tabs = wide ? SECTIONS.filter((s) => s.id !== "effects") : SECTIONS;
  const [chosen, setChosen] = useState<Section>("adjust");
  const section: Section = tabs.some((s) => s.id === chosen) ? chosen : "adjust";
  const [lastEdited, setLastEdited] = useState<Section>("adjust");
  const designTabs = tabs.filter((s) => s.id !== "export");
  const chipTab = section !== "export" ? section : designTabs.some((s) => s.id === lastEdited) ? lastEdited : designTabs[0].id;
  const [panelOpen, setPanelOpen] = useState(true);
  const [libraryOpen, setLibraryOpen] = useState(true);
  const [frameOpen, setFrameOpen] = useState(false);
  const [variationsOpen, setVariationsOpen] = useState(false);
  const [variationSeed, setVariationSeed] = useState(1);
  const [keysOpen, setKeysOpen] = useState(false);
  const [trial, setTrial] = useState<Trial | null>(null);
  const [toast, setToast] = useState<Toast | null>(null);
  const [toastShown, setToastShown] = useState(false);
  const [comparing, setComparing] = useState(false);
  const [fullscreen, setFullscreen] = useState(false);
  const [idle, setIdle] = useState(false);
  const [pickedId, setPickedId] = useState<string | null>(null);
  const [selectedText, setSelectedText] = useState<string | null>(null);
  const [sidebarView, setSidebarView] = useState<SidebarView>("effects");
  // The layer just added from the effects: Adjust rings it for a few seconds.
  const [fresh, setFresh] = useState<string | null>(null);
  const [sheetOpen, setSheetOpen] = useState(false);
  const [painting, setPainting] = useState({ brush: 0.08, erase: false });
  const [own, setOwn] = useState<OwnImage[]>([]);
  const [exportChoice, setExportChoice] = useState<ExportChoice>(EXPORT_DEFAULT);
  const [stageRatio, setStageRatio] = useState(16 / 9);
  const [viewer, setViewer] = useState<number | null>(null);
  const [dropping, setDropping] = useState(false);
  const imageInput = useRef<HTMLInputElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const textArea = useRef<HTMLTextAreaElement>(null);
  const libraryTrigger = useRef<HTMLButtonElement>(null);
  const frameTrigger = useRef<HTMLButtonElement>(null);
  const variationsTrigger = useRef<HTMLButtonElement>(null);
  const keysTrigger = useRef<HTMLButtonElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const originalButton = useRef<HTMLButtonElement>(null);
  const backButton = useRef<HTMLButtonElement>(null);
  const toastRef = useRef<HTMLDivElement>(null);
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
  const favouriteIds = useSyncExternalStore(FAVOURITES.subscribe, FAVOURITES.read, () => NO_IDS);
  const recent = useSyncExternalStore(RECENT.subscribe, RECENT.read, () => NO_IDS);
  const saved = useSavedDesigns();

  // ---- the picture ----
  const source = pictureSource(design.picture, media, own, "full");
  const pictureSize = source ? { w: source.w, h: source.h } : { w: 1600, h: 1000 };
  const stagePicture = usePicture(design.picture, media, own, "full");
  const tilePicture = usePicture(design.picture, media, own, "tile");

  // ---- trying, editing, history ----
  const tryOn = useCallback((name: string, next: Design, without?: boolean) => {
    clearTimeout(trialTimer.current);
    trialTimer.current = setTimeout(() => {
      trying.current = true;
      setTrial({ name, design: next, without });
    }, trying.current ? 0 : TRY_AFTER_MS);
  }, []);
  const endTrial = useCallback(() => {
    clearTimeout(trialTimer.current);
    trying.current = false;
    setTrial(null);
  }, []);
  const leaveTrial = useCallback(() => {
    clearTimeout(trialTimer.current);
    trialTimer.current = setTimeout(() => {
      trying.current = false;
      setTrial(null);
    }, TRY_END_MS);
  }, []);
  const run = useCallback((action: HistoryAction<Design>) => {
    if (action.type !== "commit") endTrial();
    dispatch(action);
  }, [endTrial]);
  const set = useCallback((next: Design, live?: boolean) => run({ type: "set", next, live }), [run]);
  const update = useCallback((change: (d: Design) => Design, live?: boolean) => run({ type: "update", change, live }), [run]);
  const commit = useCallback(() => dispatch({ type: "commit" }), []);
  const step = useCallback((type: "undo" | "redo") => run({ type }), [run]);
  const showToast = useCallback((next: Toast) => {
    setToast(next);
    setToastShown(true);
  }, []);
  const say = useCallback((text: string, undo?: () => void) => showToast({ text, undo }), [showToast]);
  const mockup = useCallback((what: string) => say(`Mockup: ${what} comes later.`), [say]);
  useEffect(() => {
    if (!toast || !toastShown) return;
    const t = setTimeout(() => setToastShown(false), toastMs(toast));
    return () => clearTimeout(t);
  }, [toast, toastShown]);

  // The picked layer: the one chosen, else the top one.
  const layer = design.layers.find((l) => l.id === pickedId) ?? design.layers.at(-1) ?? null;
  const pickLayer = useCallback((id: string | null) => setPickedId(id), []);
  const setLayer = useCallback((change: (l: Layer) => Layer, live?: boolean) => {
    const id = layer?.id;
    if (id) update((d) => updateLayer(d, id, change), live);
  }, [layer?.id, update]);

  // ---- the working design is kept in this browser; your images aren't, in the mockup ----
  const opened = useRef(false);
  const openDraft = useEffectEvent(() => {
    let raw: unknown = null;
    try {
      raw = JSON.parse(window.localStorage.getItem(DRAFT_KEY) ?? "null");
    } catch {
      raw = null;
    }
    if (!raw) return;
    const kept = readDesign(raw);
    if (kept) return dispatch({ type: "replace", next: kept });
    const onLibrary = typeof raw === "object" ? readDesign({ ...raw, picture: { kind: "library", id: OPENING_IMAGE } }) : null;
    if (onLibrary) {
      dispatch({ type: "replace", next: onLibrary });
      say("The mockup doesn’t keep your image after a reload.");
    }
  });
  useEffect(() => {
    if (opened.current) return;
    opened.current = true;
    openDraft();
  }, []);
  useEffect(() => {
    if (!opened.current) return;
    const t = setTimeout(() => {
      try {
        window.localStorage.setItem(DRAFT_KEY, JSON.stringify(design));
      } catch {
        // a full or blocked storage keeps the design for this visit only
      }
    }, 300);
    return () => clearTimeout(t);
  }, [design]);

  // ---- credits: the stage notes a work coming into the design for a few seconds ----
  const credits = useMemo(() => creditsOf(design, works), [design, works]);
  const creditLine = credits.map((c) => c.text).join(" · ");
  const [creditSeen, setCreditSeen] = useState({ line: "", posts: [] as string[] });
  const [creditNote, setCreditNote] = useState({ text: "", shown: false });
  if (creditLine !== creditSeen.line) {
    const arrived = credits.some((c) => !creditSeen.posts.includes(c.post));
    setCreditSeen({ line: creditLine, posts: credits.map((c) => c.post) });
    setCreditNote((note) => (arrived ? { text: creditLine, shown: true } : !creditLine ? { ...note, shown: false } : note.shown ? { ...note, text: creditLine } : note));
  }
  useEffect(() => {
    if (!creditNote.shown) return;
    const t = setTimeout(() => setCreditNote((note) => ({ ...note, shown: false })), Math.min(7000, 3000 + creditNote.text.length * 40));
    return () => clearTimeout(t);
  }, [creditNote]);

  // ---- presets ----
  const presets = useMemo(() => presetItems(works), [works]);
  const after = credits.find((c) => c.kind === "After" || c.kind === "Started from");
  const afterIndex = after ? presets.findIndex((p) => p.post === after.post) : -1;
  const afterWork = after ? works[after.post] : undefined;
  const afterThumb = afterWork?.media?.poster ?? (afterWork?.media?.type === "image" ? afterWork.media.src : undefined);
  const openViewer = useCallback((at: number) => {
    endTrial();
    setViewer(at);
    setCreditNote((note) => ({ ...note, shown: false }));
    requestAnimationFrame(() => backButton.current?.focus());
  }, [endTrial]);
  const closeViewer = useCallback(() => {
    setViewer(null);
    requestAnimationFrame(() => (originalButton.current ?? stageRef.current)?.focus());
  }, []);
  // While nothing has the focus, ← and → step the top preset in the design through the presets as listed, round the
  // ends, past those already in; its other layers stay. With no preset in, the first (or the last) goes on top.
  const stepPreset = (forward: boolean) => {
    const now = latest.current;
    const top = [...now.layers].reverse().find((l) => presets.some((p) => p.id === l.preset));
    const at = top ? presets.findIndex((p) => p.id === top.preset) : forward ? -1 : presets.length;
    const n = presets.length;
    const order = Array.from({ length: n }, (_, i) => presets[(((at + (forward ? i + 1 : -(i + 1))) % n) + n) % n]);
    const next = order.find((p) => !now.layers.some((l) => l.preset === p.id));
    if (!next) return;
    if (top) set(updateLayer(now, top.id, (l) => swapPreset(l, next.id)));
    else {
      const { design: added, layer: fresh } = addPreset(now, next.id);
      if (!fresh) return say(MAX_LAYERS_SAID);
      set(added);
      setPickedId(fresh.id);
    }
    const index = presets.indexOf(next);
    requestAnimationFrame(() => document.querySelectorAll("#sidebar-view-presets-panel [role=option]")[index]?.scrollIntoView({ block: "nearest" }));
  };

  // ---- saving ----
  const savedMatch = useMemo(() => {
    const key = designKey(design);
    return saved.items.find((s) => designKey(s.design) === key);
  }, [design, saved.items]);
  const removeSaved = useCallback((item: SavedDesign) => {
    const at = Math.max(0, saved.items.findIndex((s) => s.key === item.key));
    saved.remove(item.key);
    showToast({
      text: `Removed “${item.name}”`,
      undo: () => {
        saved.save(item.name, item.design, at);
        showToast({ text: `Restored “${item.name}”` });
      },
    });
  }, [saved, showToast]);
  const saveDesign = useCallback(() => {
    if (savedMatch) return removeSaved(savedMatch);
    const name = savedName(design, saved.items);
    saved.save(name, design);
    say(`Saved as “${name}”`);
  }, [design, removeSaved, saved, savedMatch, say]);
  const loadSaved = useCallback((item: SavedDesign) => {
    // A saved design goes on the picture you have now.
    const same = item.design.picture.kind === latest.current.picture.kind && item.design.picture.id === latest.current.picture.id;
    set({ ...item.design, picture: latest.current.picture, framing: same ? item.design.framing : CENTRED });
    setPickedId(null);
  }, [set]);

  // ---- sections and sidebars ----
  const panelShown = phone || panelOpen;
  const openSection = useCallback((id: Section) => {
    if (id !== chosen) panelScroll.current?.scrollTo({ top: 0 });
    setChosen(id);
    if (id !== "export") setLastEdited(id);
    setPanelOpen(true);
  }, [chosen]);
  const chooseSection = (id: Section) => {
    endTrial();
    if (!phone && id === section && panelOpen) return setPanelOpen(false);
    openSection(id);
  };
  const moveTab = (event: ReactKeyboardEvent<HTMLElement>) => {
    const index = tabs.findIndex((s) => s.id === section);
    const offset = { ArrowDown: 1, ArrowRight: 1, ArrowUp: -1, ArrowLeft: -1, Home: -tabs.length, End: tabs.length }[event.key];
    if (!offset) return;
    event.preventDefault();
    const next = tabs[Math.max(0, Math.min(tabs.length - 1, index + offset))].id;
    openSection(next);
    event.currentTarget.querySelector<HTMLElement>(`#tab-${next}`)?.focus();
  };
  const hideLibrary = () => {
    endTrial();
    setLibraryOpen(false);
    requestAnimationFrame(() => libraryTrigger.current?.focus());
  };
  const showLibrary = () => {
    setLibraryOpen(true);
    requestAnimationFrame(() => searchRef.current?.focus());
  };

  // ---- the sidebar's effects and presets: a click adds one as a new layer on top, and Adjust shows it; a click on
  // one already in takes it out ----
  const remember = (id: string) => RECENT.write([id, ...RECENT.read().filter((x) => x !== id)]);
  const toggleFavourite = useCallback((id: string) => {
    const list = FAVOURITES.read();
    FAVOURITES.write(list.includes(id) ? list.filter((x) => x !== id) : [id, ...list]);
  }, []);
  // a tile's name in the messages: its effect's, a preset's too, as Adjust names its layer
  const sourceName = (source: LayerSource) => {
    const effect = "preset" in source ? presetById(source.preset)?.effect : source.effect;
    return effect ? layerName({ effect }) : "the preset";
  };
  const trySource = (source: LayerSource) => {
    // with four layers there's no room for another, so there's nothing to try
    const { design: next, added, removed } = toggleSource(latest.current, source);
    if (added || removed.length) tryOn(sourceName(source), next, removed.length > 0);
  };
  const pickSource = (source: LayerSource): "added" | "removed" | "full" => {
    const before = latest.current;
    const { design: next, added, removed } = toggleSource(before, source);
    if (removed.length) {
      // the other layers stay, and so does the panel showing; the layer picked comes back with an undo
      const picked = layer?.id ?? null;
      set(next);
      say(`Removed ${sourceName(source)}`, () => {
        set(before);
        setPickedId(picked);
      });
      return "removed";
    }
    if (!added) {
      say(MAX_LAYERS_SAID);
      return "full";
    }
    set(next);
    setPickedId(added.id);
    setFresh(added.id);
    if ("effect" in source) remember(source.effect);
    // the new layer is the list's first row: an Adjust already open goes back up to it
    if (section === "adjust") panelScroll.current?.scrollTo({ top: 0, behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
    openSection("adjust");
    // below 1200px the sidebar was the tab just left: the focus goes on to the new layer rather than being lost
    requestAnimationFrame(() => {
      if (document.activeElement === document.body) panelScroll.current?.querySelector<HTMLElement>(`[data-layer="${added.id}"] button`)?.focus({ preventScroll: true });
    });
    return "added";
  };
  useEffect(() => {
    if (!fresh) return;
    const t = setTimeout(() => setFresh(null), FRESH_MS);
    return () => clearTimeout(t);
  }, [fresh]);
  const freshLayer = fresh ? design.layers.find((l) => l.id === fresh) : undefined;
  const freshName = freshLayer ? layerName(freshLayer) : null;

  // ---- text ----
  const addTextBlock = useCallback(() => {
    const { design: next, text } = addText(latest.current);
    if (!text) return say("Up to 4 text blocks.");
    set(next);
    setSelectedText(text.id);
    openSection("text");
    requestAnimationFrame(() => textArea.current?.select());
  }, [openSection, say, set]);
  const deleteText = useCallback((id: string) => {
    const before = latest.current;
    set(removeText(before, id));
    setSelectedText(null);
    say("Deleted the text block", () => set(before));
  }, [say, set]);

  // ---- your images: picked, dropped or pasted; kept on this device ----
  const addOwn = useCallback(async (file: File) => {
    if (!ACCEPTED.includes(file.type)) return say("Use a PNG, JPEG, WebP, GIF or AVIF.");
    if (file.size > MAX_BYTES) return say("That picture is over 40 MB.");
    const url = URL.createObjectURL(file);
    try {
      const image = await loadImage(url);
      const w = image.naturalWidth;
      const h = image.naturalHeight;
      const k = Math.min(1, 480 / Math.max(w, h));
      const canvas = document.createElement("canvas");
      Object.assign(canvas, { width: Math.max(1, Math.round(w * k)), height: Math.max(1, Math.round(h * k)) });
      canvas.getContext("2d")?.drawImage(image, 0, 0, canvas.width, canvas.height);
      const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.86));
      const tileUrl = blob ? URL.createObjectURL(blob) : url;
      const image_: OwnImage = { id: newId("i"), name: file.name.replace(/\.[^.]+$/, "").slice(0, 60) || "Your image", url, tileUrl, w, h, bytes: file.size };
      setOwn((list) => {
        const next = [image_, ...list];
        for (const dropped of next.slice(MAX_OWN)) {
          URL.revokeObjectURL(dropped.url);
          URL.revokeObjectURL(dropped.tileUrl);
        }
        return next.slice(0, MAX_OWN);
      });
      set({ ...latest.current, picture: { kind: "own", id: image_.id }, framing: CENTRED });
    } catch {
      URL.revokeObjectURL(url);
      say("That picture couldn’t be read.");
    }
  }, [say, set]);
  const choosePicture = useCallback((ref: PictureRef) => {
    if (ref.kind === latest.current.picture.kind && ref.id === latest.current.picture.id) return;
    set({ ...latest.current, picture: ref, framing: CENTRED });
  }, [set]);
  const removeOwn = useCallback((id: string) => {
    const gone = own.find((o) => o.id === id);
    if (!gone) return;
    if (latest.current.picture.kind === "own" && latest.current.picture.id === id) set({ ...latest.current, picture: { kind: "library", id: OPENING_IMAGE }, framing: CENTRED });
    setOwn((list) => list.filter((o) => o.id !== id));
    URL.revokeObjectURL(gone.url);
    URL.revokeObjectURL(gone.tileUrl);
    say(`Removed ${gone.name}`);
  }, [own, say, set]);
  useEffect(() => {
    const onPaste = (event: ClipboardEvent) => {
      const target = event.target as HTMLElement | null;
      if (target?.closest("input, textarea, [contenteditable=true]")) return;
      const file = [...(event.clipboardData?.files ?? [])].find((f) => f.type.startsWith("image/"));
      if (!file) return;
      event.preventDefault();
      void addOwn(file);
    };
    window.addEventListener("paste", onPaste);
    return () => window.removeEventListener("paste", onPaste);
  }, [addOwn]);
  const dragsFiles = (event: ReactDragEvent) => event.dataTransfer.types.includes("Files");

  // ---- colours: R shuffles the picked layer's ----
  const shuffle = useCallback(() => {
    const picked = layer;
    const effect = picked ? effectById(picked.effect) : undefined;
    if (!picked || !effect || effect.ownColours) return say(picked ? `${effect?.name ?? "This effect"} keeps your picture’s colours.` : "Add an effect to shuffle its colours.");
    const roles = shownRoles(effect, picked);
    if (!roles.length) return;
    const now = roles.map((r) => String(picked.values[r.key] ?? "")).filter(Boolean);
    const colours = shuffleColours({ colours: now.length >= 2 ? now : ["#1e1e1d", "#f4f1ea"], locks: now.map(() => false) }).colours;
    update((d) => ({ ...updateLayer(d, picked.id, (l) => ({ ...l, values: { ...l.values, ...assignRoles(roles, colours), ...(effect.colours.original ? { colour: effect.colours.original.custom.value } : {}) } })), origin: { ...d.origin, palette: null } }));
  }, [layer, say, update]);

  // ---- full screen ----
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
      node.requestFullscreen().catch(() => say("Full screen isn’t available here."));
    } else node.webkitRequestFullscreen?.();
  }, [say]);
  const centre = useCallback(() => set({ ...latest.current, framing: CENTRED }), [set]);

  // ---- the keys ----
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
    const onKey = (event: KeyboardEvent) => event.key === "Escape" && setTipsOff(true);
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [tipsOff]);
  const onKey = useEffectEvent((event: KeyboardEvent) => {
    if (event.defaultPrevented) return;
    const target = event.target as HTMLElement;
    const mod = event.metaKey || event.ctrlKey;
    const key = event.key.toLowerCase();
    if (mod && !event.shiftKey && !event.altKey && key === "s") {
      event.preventDefault();
      saveDesign();
      return;
    }
    if (target.closest("input:not([type=range]), textarea, select, [contenteditable=true]")) return;
    if (mod && key === "z") {
      event.preventDefault();
      step(event.shiftKey ? "redo" : "undo");
    } else if (mod && key === "y") {
      event.preventDefault();
      step("redo");
    } else if (!mod && !event.altKey) {
      // single keys pause while a menu, the pictures sheet or the viewer is open
      if (frameOpen || variationsOpen || keysOpen || sheetOpen || viewer !== null) return;
      const onPage = target === document.body || Boolean(target.closest("[data-stage]"));
      if (key === "t") addTextBlock();
      else if (key === "r") shuffle();
      else if (key === "v") setVariationsOpen(true);
      else if (key === "c") setComparing(true);
      else if (key === "f" && canGoFullscreen()) toggleFullscreen();
      else if (key === "0") centre();
      else if (key === "?") setKeysOpen(true);
      else if (key === "/" && searchRef.current?.offsetParent) {
        event.preventDefault();
        searchRef.current.focus();
      } else if ((key === "delete" || key === "backspace") && selectedText && onPage) {
        event.preventDefault();
        deleteText(selectedText);
      } else if ((key === "arrowright" || key === "arrowleft") && target === document.body) {
        event.preventDefault();
        stepPreset(key === "arrowright");
      }
    }
  });
  useEffect(() => {
    const down = (event: KeyboardEvent) => onKey(event);
    const up = (event: KeyboardEvent) => event.key.toLowerCase() === "c" && setComparing(false);
    const blur = () => setComparing(false);
    window.addEventListener("keydown", down);
    window.addEventListener("keyup", up);
    window.addEventListener("blur", blur);
    return () => {
      window.removeEventListener("keydown", down);
      window.removeEventListener("keyup", up);
      window.removeEventListener("blur", blur);
    };
  }, []);

  // ---- Variations and Remix ----
  const takes = useMemo(() => (variationsOpen ? variations(design, variationSeed) : []), [variationsOpen, design, variationSeed]);
  const closeFrame = useCallback(() => setFrameOpen(false), []);
  const closeKeys = useCallback(() => setKeysOpen(false), []);
  const closeVariations = useCallback(() => {
    setVariationsOpen(false);
    endTrial();
  }, [endTrial]);
  const palettes = useMemo(() => ARCHIVE_PALETTES.filter((p) => works[p.post]), [works]);
  const doRemix = (event: ReactMouseEvent<HTMLElement>) => {
    turnIcon(event, 144);
    set(remix(latest.current, Math.floor(Math.random() * 2 ** 31), remixPresets(works), palettes));
    setPickedId(null);
  };

  // ---- the stage's tool: paint or place the picked layer's mask while Adjust is open, else frame the picture ----
  const tool: StageTool =
    section === "adjust" && layer && viewer === null && !comparing
      ? layer.mask.kind === "paint"
        ? { kind: "paint", layer: layer.id, brush: painting.brush, erase: painting.erase }
        : layer.mask.kind === "spot"
          ? { kind: "spot", layer: layer.id }
          : FRAME_TOOL
      : FRAME_TOOL;
  const onSelectText = useCallback((id: string | null) => {
    setSelectedText(id);
    if (id) openSection("text");
  }, [openSection]);
  const onText = useCallback((id: string, patch: Parameters<typeof updateText>[2], live: boolean) => update((d) => updateText(d, id, patch), live), [update]);
  const onEditText = useCallback((id: string) => {
    setSelectedText(id);
    openSection("text");
    requestAnimationFrame(() => textArea.current?.focus());
  }, [openSection]);
  const onFraming = useCallback((framing: Framing, live: boolean) => update((d) => ({ ...d, framing: clampFraming(framing) }), live), [update]);
  const onMask = useCallback((id: string, change: (mask: Mask) => Mask, live: boolean) => update((d) => updateLayer(d, id, (l) => ({ ...l, mask: change(l.mask) })), live), [update]);

  const api: EditorApi = {
    design,
    set,
    commit,
    layer,
    pickLayer,
    setLayer,
    tryOn,
    leaveTrial,
    endTrial,
    say,
    mockup,
    phone,
    tilePicture,
    stagePicture,
    works,
  };
  const savedPicture = (d: Design) => (d.picture.kind === "library" ? libraryUrl(media, d.picture.id, "tile") : own.find((o) => o.id === d.picture.id)?.tileUrl);
  const sidebar = useSidebar({
    api,
    media,
    view: sidebarView,
    onView: setSidebarView,
    favouriteIds,
    recent,
    onFavourite: toggleFavourite,
    onTry: trySource,
    onPick: pickSource,
    saved,
    savedMatch,
    savedPicture,
    onSave: saveDesign,
    onRemoveSaved: removeSaved,
    onLoadSaved: loadSaved,
    onViewPreset: (id) => openViewer(Math.max(0, presets.findIndex((p) => p.id === id))),
    searchRef,
  });

  // ---- export ----
  const code = useMemo(() => codeText(design, exportChoice.code), [design, exportChoice.code]);
  const prompt = useMemo(() => promptText(design, creditLine), [design, creditLine]);
  const summary = exportSummary(exportChoice, design, pictureSize, stageRatio, prompt);

  // ---- what each tab shows ----
  const panelTop: ReactNode =
    section === "effects" ? sidebar.top : section === "export" ? <div className={styles.panelTop}><ExportKinds value={exportChoice.kind} onChange={(kind) => setExportChoice({ ...exportChoice, kind })} /></div> : null;
  const body: Record<Section, () => ReactNode> = {
    effects: () => sidebar.body,
    image: () => <ImagePanel api={api} media={media} own={own} onPickFile={() => imageInput.current?.click()} onUse={choosePicture} onRemoveOwn={removeOwn} onViewAll={() => setSheetOpen(true)} />,
    adjust: () => <AdjustPanel api={api} fresh={fresh} painting={painting} setPainting={setPainting} />,
    colours: () => <ColoursPanel api={api} onFromImage={async () => (stagePicture ? pictureColours(stagePicture, 5) : null)} />,
    text: () => <TextPanel api={api} selected={selectedText} onSelect={setSelectedText} textArea={textArea} />,
    export: () => (
      <>
        <ExportOptions design={design} picture={pictureSize} stageRatio={stageRatio} choice={exportChoice} onChange={setExportChoice} credits={creditLine} code={code} prompt={prompt} />
        {phone ? <ExportMore choice={exportChoice} phone onMockup={mockup} /> : null}
      </>
    ),
  };

  const pickFrame = (frame: Frame) => {
    set({ ...design, frame });
    setFrameOpen(false);
    frameTrigger.current?.focus();
  };
  const frameOption = (frame: Frame, name: string, use: string) => (
    <button key={frame} type="button" role="radio" aria-checked={design.frame === frame} tabIndex={design.frame === frame ? 0 : -1} onClick={() => pickFrame(frame)}>
      <span className={styles.glyphBox}><FrameGlyph frame={frame} picture={pictureSize} /></span>
      <span className={styles.frameText}>{name}<small>{use}</small></span>
    </button>
  );
  const keys = apple ? { undo: "⌘Z", redo: "⇧⌘Z", save: "⌘S" } : { undo: "Ctrl+Z", redo: "Ctrl+Shift+Z", save: "Ctrl+S" };
  const compareProps = {
    "aria-label": "Compare with your picture (hold)",
    "aria-pressed": comparing,
    onPointerDown: (event: ReactPointerEvent<HTMLElement>) => {
      event.currentTarget.setPointerCapture(event.pointerId);
      setComparing(true);
    },
    onPointerUp: () => setComparing(false),
    onPointerCancel: () => setComparing(false),
    onKeyDown: (event: ReactKeyboardEvent<HTMLElement>) => (event.key === " " || event.key === "Enter") && setComparing(true),
    onKeyUp: () => setComparing(false),
    onBlur: () => setComparing(false),
    onContextMenu: (event: ReactMouseEvent) => event.preventDefault(),
  };
  const fullscreenButton = fullscreenable ? (
    <button type="button" className={phone ? undefined : styles.toolButton} data-icon aria-label={fullscreen ? "Exit full screen" : "Full screen"} data-tip={`${fullscreen ? "Exit full screen" : "Full screen"} · F`} data-tip-side={phone ? "top-end" : "bottom-end"} onClick={toggleFullscreen}>
      <span className={styles.morph} data-on={!fullscreen}>
        <Maximize size={phone ? 15 : 16} strokeWidth={1.75} aria-hidden="true" />
        <Minimize size={phone ? 15 : 16} strokeWidth={1.75} aria-hidden="true" />
      </span>
    </button>
  ) : null;
  const shown = trial?.design ?? design;
  const centred = design.framing.zoom === 1 && design.framing.x === 0 && design.framing.y === 0;

  return (
    <main
      className={`${styles.editor} ${fx.editor}`}
      data-phone={phone || undefined}
      data-wide={wide || undefined}
      data-library-hidden={(wide && !libraryOpen) || undefined}
      data-panel-hidden={!panelShown || undefined}
      data-exporting={section === "export" || undefined}
      data-tips-off={tipsOff || undefined}
    >
      <h1 className={styles.srOnly}>Image Effects</h1>
      <input ref={imageInput} type="file" accept={ACCEPTED.join(",")} hidden onChange={(event) => {
        const file = event.target.files?.[0];
        event.target.value = "";
        if (file) void addOwn(file);
      }} />

      {wide ? (
        <aside id="sidebar" className={styles.library} aria-labelledby="sidebar-title" hidden={!libraryOpen}>
          <div className={styles.panelHead}>
            <h2 id="sidebar-title" className={styles.panelTitle}>Effects</h2>
            <button type="button" className={styles.iconButton} aria-label="Hide effects" data-tip="Hide effects" onClick={hideLibrary}>
              <PanelLeftClose size={16} strokeWidth={1.75} aria-hidden="true" />
            </button>
          </div>
          {sidebar.top}
          <div ref={scrollFade} className={styles.sections}>
            <div className={styles.sectionBody}>{sidebar.body}</div>
          </div>
        </aside>
      ) : null}

      {/* The picture's toolbar: history and compare on the left, the frame in the middle, takes, Save and full screen on the right. */}
      <div className={styles.toolbar} role="toolbar" aria-label="Design">
        <div className={styles.toolGroup}>
          {wide && !libraryOpen ? (
            <>
              <button ref={libraryTrigger} type="button" className={styles.toolButton} data-icon aria-label="Show effects" aria-controls="sidebar" aria-expanded={false} data-tip="Show effects" data-tip-side="bottom-start" onClick={showLibrary}>
                <PanelLeftOpen size={16} strokeWidth={1.75} aria-hidden="true" />
              </button>
              <span className={styles.divider} aria-hidden="true" />
            </>
          ) : null}
          <button type="button" className={styles.toolButton} data-icon aria-label="Undo" aria-keyshortcuts={apple ? "Meta+Z" : "Control+Z"} data-tip={`Undo · ${keys.undo}`} data-tip-side="bottom-start" {...OWN_DISABLED_STATE} disabled={!canUndo(steps)} onClick={() => step("undo")}><Undo2 size={16} strokeWidth={1.75} aria-hidden="true" /></button>
          <button type="button" className={styles.toolButton} data-icon aria-label="Redo" aria-keyshortcuts={apple ? "Shift+Meta+Z" : "Control+Shift+Z"} data-tip={`Redo · ${keys.redo}`} data-tip-side="bottom-start" {...OWN_DISABLED_STATE} disabled={!canRedo(steps)} onClick={() => step("redo")}><Redo2 size={16} strokeWidth={1.75} aria-hidden="true" /></button>
          {phone ? null : (
            <>
              <span className={styles.divider} aria-hidden="true" />
              <button type="button" className={styles.toolButton} data-icon aria-keyshortcuts="C" data-tip="Hold to compare · C" data-tip-side="bottom-start" {...compareProps}>
                <Columns2 size={16} strokeWidth={1.75} aria-hidden="true" />
              </button>
            </>
          )}
        </div>
        <div className={styles.toolMiddle}>
          <button ref={frameTrigger} type="button" className={styles.toolButton} aria-haspopup="dialog" aria-expanded={frameOpen} aria-label={`Frame: ${frameName(design.frame)}`} onClick={() => setFrameOpen(!frameOpen)}>
            <span className={styles.glyphBox}><FrameGlyph frame={design.frame} picture={pictureSize} /></span>
            {splitParts(design.frame) ? `Split · ${splitParts(design.frame)}` : frameName(design.frame)}
            <ChevronDown size={14} aria-hidden="true" />
          </button>
          <Picker open={frameOpen} onClose={closeFrame} title="Frame" description="Export sizes follow the frame." className={styles.popFrame} returnFocus={frameTrigger} bare>
            <div className={styles.frameMenu}>
              <div className={styles.frameCols} role="radiogroup" aria-label="Frame" onKeyDown={moveRadio}>
                <div className={styles.frameCol}>
                  <p className={styles.frameHead}>Frame</p>
                  {FRAMES.map((f) => frameOption(f.id, f.label, f.use))}
                </div>
                <div className={styles.frameCol}>
                  <p className={styles.frameHead}>Split for X</p>
                  {SPLITS.map((s) => frameOption(s.id, s.label, "One wide picture, in parts"))}
                </div>
              </div>
            </div>
          </Picker>
        </div>
        <div className={styles.toolGroup} data-end>
          <button ref={variationsTrigger} type="button" className={styles.toolButton} data-icon aria-haspopup="dialog" aria-expanded={variationsOpen} aria-keyshortcuts="V" aria-label="Variations: six takes on this design" data-tip="Variations · V" data-tip-side="bottom-end" onClick={() => (variationsOpen ? closeVariations() : setVariationsOpen(true))}>
            <WandSparkles size={16} strokeWidth={1.75} aria-hidden="true" />
          </button>
          <button type="button" className={styles.toolButton} data-icon aria-label="Remix: a new look from the presets and palettes" data-tip="Remix: a new look" data-tip-side="bottom-end" onClick={doRemix}>
            <Sparkles size={16} strokeWidth={1.75} aria-hidden="true" />
          </button>
          <button
            type="button"
            className={styles.toolButton}
            data-icon
            data-save
            aria-label="Save this design"
            aria-pressed={Boolean(savedMatch)}
            aria-keyshortcuts={apple ? "Meta+S" : "Control+S"}
            data-tip={savedMatch ? `Saved as “${savedMatch.name}” · click to remove` : `Save · ${keys.save}`}
            data-tip-side="bottom-end"
            onClick={saveDesign}
          >
            <Bookmark size={16} strokeWidth={1.75} fill={savedMatch ? "currentColor" : "none"} aria-hidden="true" />
          </button>
          {phone ? null : fullscreenButton}
        </div>
        <Picker open={variationsOpen} onClose={closeVariations} title="Variations" description={phone ? "Tap one to keep it." : "Hover to try, click to keep."} className={fx.popVariations} returnFocus={variationsTrigger}>
          <OptionGroup label="Six takes" columns="small" onPreviewEnd={leaveTrial}>
            {takes.map((take, i) => (
              <Option
                key={`${variationSeed}-${i}`}
                label={`Take ${i + 1}`}
                selected={false}
                focusable={i === 0}
                onPreview={() => tryOn(`take ${i + 1}`, take)}
                onSelect={() => {
                  set(take);
                  setPickedId(null);
                  closeVariations();
                  variationsTrigger.current?.focus();
                }}
              >
                <Tile picture={tilePicture} layers={take.layers} texts={take.texts} className={styles.tileThumb} width={160} height={112} />
                <span className={styles.tileName}>Take {i + 1}</span>
              </Option>
            ))}
          </OptionGroup>
          <button type="button" className={`${styles.secondary} ${fx.another}`} onClick={(event) => { turnIcon(event, 180); setVariationSeed((s) => s + 1); }}>
            <Shuffle size={14} aria-hidden="true" />Another six
          </button>
        </Picker>
      </div>

      <div className={`${styles.work} ${fx.work}`}>
        <div
          ref={stageRef}
          className={styles.stageWrap}
          data-stage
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
            if (file) void addOwn(file);
          }}
        >
          <Stage
            design={shown}
            picture={stagePicture}
            pictureSize={pictureSize}
            plain={comparing}
            draft={steps.base !== null}
            tool={tool}
            selectedText={selectedText}
            onSelectText={onSelectText}
            onText={onText}
            onEditText={onEditText}
            onFraming={onFraming}
            onMask={onMask}
            onCommit={commit}
            onShape={setStageRatio}
          />
          {dropping ? <p className={styles.dropHint} aria-hidden="true">Drop an image to use it</p> : null}
          {trial && !fullscreen ? (
            <p className={styles.trying} aria-hidden="true">
              {trial.without ? <>Without <b>{trial.name}</b><span>Click to remove it</span></> : <>Trying <b>{trial.name}</b><span>Click to keep it</span></>}
            </p>
          ) : comparing ? (
            <p className={styles.trying} aria-hidden="true"><b>Your picture</b><span>Let go to see the design</span></p>
          ) : null}
          {viewer !== null ? (
            // Use this preset puts it in, In use takes it out, and the stage shows the design; with no room it stays
            <PresetViewer items={presets} at={viewer} onAt={setViewer} onUse={(id) => pickSource({ preset: id }) !== "full" && closeViewer()} onClose={closeViewer} api={api} backRef={backButton} />
          ) : phone || (afterWork && afterIndex >= 0) || !centred ? (
            <div className={styles.stageControls} role="group" aria-label="Picture">
              {afterWork && afterIndex >= 0 ? (
                <button ref={originalButton} type="button" className={styles.originalThumb} aria-label={`View the original, ${afterWork.title} by ${afterWork.creator.name}`} data-tip={`View original: ${afterWork.title}`} data-tip-side="top-end" onClick={() => openViewer(afterIndex)}>
                  {afterThumb ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={afterThumb} alt="" />
                  ) : (
                    <ImageIcon size={15} strokeWidth={1.75} aria-hidden="true" />
                  )}
                </button>
              ) : null}
              {!centred ? (
                <button type="button" aria-label="Centre the picture" data-tip="Centre · 0" data-tip-side="top-end" onClick={centre}><LocateFixed size={15} strokeWidth={1.75} aria-hidden="true" /></button>
              ) : null}
              {phone ? (
                <>
                  <button type="button" data-tip="Hold to compare" data-tip-side="top-end" {...compareProps}><Columns2 size={15} strokeWidth={1.75} aria-hidden="true" /></button>
                  {fullscreenButton}
                </>
              ) : null}
            </div>
          ) : null}
          {viewer === null && !fullscreen ? (
            <p className={styles.stageCredit} data-show={creditNote.shown || undefined} aria-hidden="true">{creditNote.text}</p>
          ) : null}
          <p className={styles.srOnly} aria-live="polite">{creditLine}</p>
        </div>
      </div>

      <div
        className={`${styles.rail} ${fx.rail}`}
        data-on-export={section === "export" || undefined}
        style={{ ["--tab" as string]: designTabs.findIndex((s) => s.id === chipTab) } as CSSProperties}
      >
        <div className={fx.railTabs} role="tablist" aria-label="Edit the picture" aria-orientation={phone ? "horizontal" : "vertical"} onKeyDown={moveTab}>
          {tabs.map(({ id, label, icon: Icon }) => {
            const count = id === "adjust" ? design.layers.length : id === "text" ? design.texts.length : 0;
            return (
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
                aria-label={count ? `${label}: ${count}` : undefined}
                onClick={() => chooseSection(id)}
              >
                <span className={styles.railIcon}>
                  <Icon size={18} strokeWidth={1.75} aria-hidden="true" />
                  {count ? <span key={count} className={styles.railCount} aria-hidden="true">{count}</span> : null}
                </span>
                <span>{label}</span>
              </button>
            );
          })}
        </div>
        {/* at the rail's foot on a computer (user, 2026-12-08); the sheet still opens over the stage */}
        {!phone ? (
          <button ref={keysTrigger} type="button" className={fx.railKeys} aria-label="Keyboard shortcuts" aria-haspopup="dialog" aria-expanded={keysOpen} data-tip="Keyboard shortcuts · ?" onClick={() => setKeysOpen(!keysOpen)}>
            <Keyboard size={18} strokeWidth={1.75} aria-hidden="true" />
          </button>
        ) : null}
      </div>

      <section id="edit-panel" className={styles.panel} role="tabpanel" aria-labelledby={`tab-${section}`} hidden={!panelShown}>
        <div className={styles.panelHead}>
          <h2 className={styles.panelTitle}>{SECTIONS.find((s) => s.id === section)?.label}</h2>
          {!phone ? (
            <button type="button" className={styles.iconButton} aria-label="Hide panel" data-tip="Hide panel" data-tip-side="bottom-end" onClick={() => { setPanelOpen(false); document.getElementById(`tab-${section}`)?.focus(); }}>
              <PanelRightClose size={16} strokeWidth={1.75} aria-hidden="true" />
            </button>
          ) : null}
        </div>
        {phone ? null : panelTop}
        <div ref={panelSections} className={`${styles.sections} ${section === "image" && !phone ? fx.footFade : ""}`}>
          {phone ? panelTop : null}
          {section === "export" ? (
            <div key={`export-${exportChoice.kind}`} id={`export-kind-${exportChoice.kind}-panel`} role="tabpanel" aria-labelledby={`export-kind-${exportChoice.kind}`} className={styles.sectionBody}>
              {body.export()}
            </div>
          ) : (
            <div key={section} className={styles.sectionBody}>{body[section]()}</div>
          )}
        </div>
        {section === "export" ? <ExportActions choice={exportChoice} summary={summary} format={imageFormat(exportChoice, design)} more={!phone} onMockup={mockup} /> : null}
        {section === "image" && !phone ? <ViewAllFoot onViewAll={() => setSheetOpen(true)} /> : null}
      </section>

      <LibrarySheet
        open={sheetOpen}
        onClose={() => setSheetOpen(false)}
        media={media}
        current={design.picture.kind === "library" ? design.picture.id : null}
        onPick={(id) => {
          choosePicture({ kind: "library", id });
          setSheetOpen(false);
        }}
      />

      <Picker open={keysOpen} onClose={closeKeys} title="Keyboard shortcuts" description="Single keys work outside text fields." className={fx.popKeys} returnFocus={keysTrigger}>
        <div className={fx.keys}>
          {keyRows(apple).map((group) => (
            <section key={group.title}>
              <h3>{group.title}</h3>
              <dl>
                {group.rows.map(([keysText, does]) => (
                  <div key={does}>
                    <dt><kbd>{keysText}</kbd></dt>
                    <dd>{does}</dd>
                  </div>
                ))}
              </dl>
            </section>
          ))}
        </div>
      </Picker>

      <p className={styles.srOnly} role="status">{toastShown ? toast?.text : ""}</p>
      {/* the ring on a layer just added, for screen readers */}
      <p className={styles.srOnly} role="status">{freshName ? `Added ${freshName} on top` : ""}</p>
      <div ref={toastRef} className={styles.toast} data-show={toastShown || undefined} data-over-viewer={viewer !== null || undefined} inert={!toastShown}>
        <span aria-hidden="true">{toast?.text}</span>
        {toast?.undo ? <button type="button" onClick={toast.undo}>Undo</button> : null}
      </div>
    </main>
  );
}
