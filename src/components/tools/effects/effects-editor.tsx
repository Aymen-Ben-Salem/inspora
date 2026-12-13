"use client";

import {
  type CSSProperties,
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
  ChevronDown,
  Columns2,
  Download,
  Image as ImageIcon,
  ImagePlus,
  Keyboard,
  LayoutGrid,
  LocateFixed,
  Palette,
  Shuffle,
  SlidersHorizontal,
  Sparkles,
  Type,
  WandSparkles,
} from "lucide-react";
import { publicPalettes, remixPalettes } from "@/features/tools/color/palette-pool";
import { creditLine as lineOf } from "@/features/tools/credits/credit";
import type { Works } from "@/features/tools/credits/works";
import { designCredits } from "@/features/tools/effects/credits";
import {
  type Design,
  type Frame,
  type Framing,
  type Layer,
  type LayerSource,
  type Mask,
  type PictureRef,
  type Stroke,
  type TextBlock,
  CENTRED,
  FRAMES,
  MAX_LAYERS,
  SPLITS,
  addText,
  frameName,
  frameRatio,
  initialDesign,
  newId,
  newTextY,
  restoreLayers,
  restoreText,
  splitParts,
  toggleSource,
} from "@/features/tools/effects/design";
import { type Action, type Change, canRedo, canUndo, editorReducer, startEditor } from "@/features/tools/effects/editor-state";
import type { TextBox } from "@/features/tools/effects/engine";
import { OPENING_IMAGE } from "@/features/tools/effects/library";
import { scaledNote } from "@/features/tools/effects/pictures/intake";
import { layerName, presetName } from "@/features/tools/effects/presets";
import { type Aim, defaultAim } from "@/features/tools/effects/export/zoom";
import { fitFraming } from "@/features/tools/effects/stage";
import { remix, variations } from "@/features/tools/effects/takes";
import { effectById } from "@/features/tools/effects/table";
import { codeFromHash } from "@/features/tools/code/base64url";
import { encodeDesign } from "@/features/tools/effects/code/link";
import { moveRadio, Option, OptionGroup, Picker, usePhone, useWide } from "../picker";
import { MenuHighlight } from "../menu-highlight";
import { keptValue, useWriteBehind } from "../browser-storage";
import { ExportKinds } from "../export-frame";
import { useApple, useEditorKeys, useTipsOff } from "../keys";
import { Panel, Rail, Sidebar, useSections, useSidebarState } from "../panel";
import { FullscreenButton, StageCredit, StageFrame, TryingNote, canGoFullscreen, useCreditNote, useFullscreen, useTrial } from "../stage-shell";
import { ToastPill, useToast } from "../toast";
import { SaveButton, ShowSidebarButton, UndoRedo, turnIcon } from "../toolbar";
import styles from "../tools.module.css";
import { AdjustPanel, PAINTING_START, type Painting } from "./adjust-panel";
import { ColoursPanel, shuffleChange } from "./colours-panel";
import type { EditorApi } from "./editor-api";
import { AimBox, startingAim } from "./aim-box";
import { EXPORT_DEFAULT, type ExportChoice, ExportActions, ExportMore, ExportOptions } from "./export-panel";
import { useCodeExport } from "./use-code-export";
import { ImagePanel, LibrarySheet, ViewAllFoot } from "./image-panel";
import { useOwnImages } from "./own-images";
import { enginePicture, pictureColours, pictureSource } from "./pictures";
import { PresetViewer, presetItems } from "./presets-panel";
import { type SavedDesign, TOOL_PATH, clearAddressDesign, designKey, holdSaveForSignIn, keepDraft, mockupSaveCount, openCode, readDraft, savedName, storeCode, takeHeldSave, useSavedDesigns } from "./design-storage";
import { sharePreview } from "./share-preview";
import { useToolsAccount } from "../tools-account";
import { copyLink, linkCopiedText, savedFailureText } from "../copy-link";
import { type SidebarView, useSidebar } from "./sidebar";
import { Stage, type StageTool } from "./stage";
import { TextPanel } from "./text-panel";
import { Tile } from "./tiles";
import { useEffectsExport } from "./use-export";
import { focusSoon } from "./focus";
import fx from "./effects.module.css";

// The Image Effects editor (ticket 05): the reviewed mockup's layout and controls on the real engine. The design and its
// history live in a typed reducer (editor-state.ts); the stage draws through the engine in a worker (stage-engine.ts);
// tiles draw on a second engine in idle time (tiles.tsx). Text blocks, the picture library, presets, saved designs and
// export stay as the mockup left them until their tickets.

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

const FRAME_TOOL: StageTool = { kind: "frame" };
// What the file picker offers. iOS hands over a HEIC photo as a JPEG when only these are asked for.
const ACCEPTED = ["image/png", "image/jpeg", "image/webp", "image/gif", "image/avif"];

/** A turn of a button's icon, a little quicker than Backgrounds' (the mockup's, as reviewed). */
const turn = (event: ReactMouseEvent<HTMLElement>, degrees: number) => turnIcon(event, degrees, 420);

// ---------- what this browser keeps: conveniences only (the last tab, the draft, favourite and recent effects) ----------
function storedList(key: string, max: number) {
  return keptValue<string[]>(key, {
    parse(raw) {
      try {
        const value: unknown = JSON.parse(raw ?? "[]");
        return Array.isArray(value) ? value.filter((id): id is string => typeof id === "string" && Boolean(effectById(id))).slice(0, max) : [];
      } catch {
        return [];
      }
    },
    format: (list) => JSON.stringify(list.slice(0, max)),
  });
}
const FAVOURITES = storedList("inspora.effects.favourites.v1", 80);
const RECENT = storedList("inspora.effects.recent.v1", 12);
const NO_IDS: string[] = [];
const noSubscription = () => () => {};
const LAST_TAB = keptValue<string | null>("inspora.effects.tab.v1", { parse: (raw) => raw || null, format: (tab) => tab ?? "" });
const useLastTab = () => useSyncExternalStore(LAST_TAB.subscribe, LAST_TAB.read, () => null);
const writeTab = (tab: string) => LAST_TAB.write(tab);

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

/**
 * How light the picture on the stage is (0 to 1) across the band a new text block takes, at `y` (a share of the frame's
 * height): read from what the stage shows, as his build reads it, so an effect's own paper counts. Undefined where
 * there's nothing to read yet, or it can't be read.
 */
function stageLight(stage: HTMLElement | null, y: number): number | undefined {
  const canvas = stage?.querySelector<HTMLCanvasElement>(`canvas.${CSS.escape(fx.stageCanvas)}:not(.${CSS.escape(fx.stageCover)})`);
  if (!canvas || canvas.width < 2 || canvas.height < 2) return undefined;
  try {
    const probe = document.createElement("canvas");
    probe.width = probe.height = 8;
    const g = probe.getContext("2d", { willReadFrequently: true });
    if (!g) return undefined;
    const top = Math.max(0, y - 0.08);
    const bottom = Math.min(1, y + 0.08);
    // the middle 80% across, where the block's words go
    g.drawImage(canvas, canvas.width * 0.1, canvas.height * top, canvas.width * 0.8, canvas.height * (bottom - top), 0, 0, 8, 8);
    const d = g.getImageData(0, 0, 8, 8).data;
    let light = 0;
    for (let i = 0; i < d.length; i += 4) light += 0.2126 * d[i] + 0.7152 * d[i + 1] + 0.0722 * d[i + 2];
    return light / 64 / 255;
  } catch {
    return undefined;
  }
}

/** The keyboard help sheet's rows. */
function keyRows(apple: boolean): { title: string; rows: [string, string][] }[] {
  const mod = apple ? "⌘" : "Ctrl+";
  const shift = apple ? "⇧" : "Shift+";
  return [
    { title: "Design", rows: [[`${mod}Z`, "Undo"], [apple ? "⇧⌘Z" : "Ctrl+Shift+Z", "Redo"], [`${mod}S`, "Save"], [`${mod}C`, "Copy image"], ["T", "Add text"], ["R", "Shuffle colours"], ["V", "Variations"], ["Z", "Export a zoom clip"]] },
    { title: "Picture", rows: [["Hold C", "Compare with your picture"], ["F", "Full screen"], ["+ −", "Zoom in or out"], ["0", "Centre the picture"], ["Arrows", `On the picture: move it, or a mask’s spot; ${shift}arrows for more`], ["← →", "Previous or next preset"], ["/", "Search the sidebar"]] },
    { title: "Text blocks and layers", rows: [["Arrows", `Nudge a text block, ${shift}arrows for 10`], ["Enter", "Edit a text block’s words"], ["Delete", "Delete the chosen text block"], [apple ? "⌥↑ ⌥↓" : "Alt+↑ Alt+↓", "Move the focused layer"], [apple ? "Hold ⌥" : "Hold Alt", "Painting a mask: erase"], ["F", "On an effect: favourite it"]] },
    { title: "Menus", rows: [["Esc", "Close a menu, or stop painting a mask"], ["?", "This sheet"]] },
  ];
}

/**
 * Copy link waits this long for a short link, then copies the long one. Longer than Backgrounds' 5 s: the preview
 * starts an engine of its own and loads the full-size picture before the server sees it.
 */
const SHORT_LINK_WAIT_MS = 8000;
/** A link's design made on someone's own picture shows on the opening picture, and says so. */
const ON_OUR_PICTURE = "This design was made on someone’s own picture, so it’s on an Inspora picture. Add yours to see it there.";

/** A short link the page opened: its id and design code, or "missing" (an unknown or taken-down link). */
export type OpenedShare = { id: string; code: string } | "missing";

type Props = { works: Works; media: string; share?: OpenedShare };

export function EffectsEditor({ works, media, share }: Props) {
  // A short link's design is known on the server, so the page renders it from the start.
  const [steps, dispatch] = useReducer(editorReducer, share, (opened) => startEditor((opened !== "missing" && openCode(opened?.code)?.design) || initialDesign()));
  const design = steps.present;
  const latest = useRef(design);
  useLayoutEffect(() => {
    latest.current = design;
  });
  const phone = usePhone();
  const wide = useWide();
  const apple = useApple();
  const tabs = wide ? SECTIONS.filter((s) => s.id !== "effects") : SECTIONS;
  const { trial, tryOn, endTrial, leaveTrial } = useTrial<Design>();
  const { toast, shown: toastShown, showToast, say } = useToast();
  const panelScroll = useRef<HTMLDivElement | null>(null);
  // The tab chosen, else the one last open in this browser, else Adjust.
  const lastTab = useLastTab();
  const opening = lastTab && tabs.some((s) => s.id === lastTab) ? lastTab : "adjust";
  // a tab opened any way (a click, the arrow keys on the rail, the editor) ends a try
  const onTabOpen = useCallback((tab: string) => {
    writeTab(tab);
    endTrial();
  }, [endTrial]);
  const sections = useSections({ tabs, opening, firstEdited: "adjust", phone, scrollRef: panelScroll, onOpen: onTabOpen, onChoose: endTrial });
  const { section, panelShown, openSection } = sections;
  const [frameOpen, setFrameOpen] = useState(false);
  const [variationsOpen, setVariationsOpen] = useState(false);
  const [variationSeed, setVariationSeed] = useState(1);
  const [keysOpen, setKeysOpen] = useState(false);
  const [comparing, setComparing] = useState(false);
  const [pickedId, setPickedId] = useState<string | null>(null);
  const [selectedText, setSelectedText] = useState<string | null>(null);
  const [sidebarView, setSidebarView] = useState<SidebarView>("effects");
  // The layer just added from the effects: Adjust rings it for a few seconds.
  const [fresh, setFresh] = useState<string | null>(null);
  const [sheetOpen, setSheetOpen] = useState(false);
  const [painting, setPainting] = useState<Painting>(PAINTING_START);
  const { own, opened: ownOpened, late: ownLate, adding, add: addKept, remove: removeKept } = useOwnImages();
  const [draftOpen, setDraftOpen] = useState(false);
  const [exportChoice, setExportChoice] = useState<ExportChoice>(EXPORT_DEFAULT);
  const [stageRatio, setStageRatio] = useState(16 / 9);
  // the zoom clip: where its camera ends, for the picture it was set on, and whether Play shows the move
  const [aimed, setAimed] = useState<{ key: string; aim: Aim } | null>(null);
  const [playing, setPlaying] = useState(false);
  // how the engine laid the text blocks out on the stage: the Text panel's positions place them by it
  const [textBoxes, setTextBoxes] = useState<readonly TextBox[]>([]);
  const [viewer, setViewer] = useState<number | null>(null);
  const imageInput = useRef<HTMLInputElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const textArea = useRef<HTMLTextAreaElement>(null);
  const frameTrigger = useRef<HTMLButtonElement>(null);
  const variationsTrigger = useRef<HTMLButtonElement>(null);
  const keysTrigger = useRef<HTMLButtonElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const originalButton = useRef<HTMLButtonElement>(null);
  const backButton = useRef<HTMLButtonElement>(null);
  const toastRef = useRef<HTMLDivElement>(null);
  const favouriteIds = useSyncExternalStore(FAVOURITES.subscribe, FAVOURITES.read, () => NO_IDS);
  const recent = useSyncExternalStore(RECENT.subscribe, RECENT.read, () => NO_IDS);
  // Saved designs live in the account: signed out, the Saved view offers sign-in instead.
  const account = useToolsAccount();

  // ---- trying, editing, history ----
  const run = useCallback((action: Action) => {
    if (action.type !== "commit" && action.type !== "cancel") endTrial();
    dispatch(action);
  }, [endTrial]);
  const change = useCallback((next: Change, live?: boolean) => run({ type: "change", change: next, live }), [run]);
  /** A whole design: a take, a remix, a saved design, Undo in a message. */
  const set = useCallback((next: Design) => change({ kind: "design", design: next }), [change]);
  const commit = useCallback(() => dispatch({ type: "commit" }), []);
  const cancel = useCallback(() => dispatch({ type: "cancel" }), []);
  const step = useCallback((type: "undo" | "redo") => run({ type }), [run]);
  // The picked layer: the one chosen, else the top one.
  const layer = design.layers.find((l) => l.id === pickedId) ?? design.layers.at(-1) ?? null;
  // The chosen text block, while the design has it (Undo can take it away).
  const chosenText = selectedText !== null && design.texts.some((t) => t.id === selectedText) ? selectedText : null;
  const pickLayer = useCallback((id: string | null) => setPickedId(id), []);
  /** Undo in a "Removed …" message: the layers back at their places, keeping what changed since, and picked again. */
  const putBackLayers = useCallback((removed: readonly { layer: Layer; at: number }[], pick: string | null) => {
    const now = latest.current;
    if (restoreLayers(now, removed) === now) {
      // back already (Undo in the toolbar got there first), or no room for them
      if (removed.some(({ layer }) => !now.layers.some((l) => l.id === layer.id))) say(MAX_LAYERS_SAID);
      return;
    }
    change({ kind: "restore-layers", layers: removed });
    setPickedId(pick);
  }, [change, say]);

  // ---- the picture: the engine draws on its file; tiles on a small copy. One of your images that has gone (removed,
  // then brought back by Undo) shows the opening picture. The stage waits for the draft, so it never starts on a
  // picture it is about to leave. ----
  const shown = trial?.design ?? design;
  const orOpening = (ref: PictureRef): PictureRef => (ref.kind === "own" && !own.some((o) => o.id === ref.id) ? { kind: "library", id: OPENING_IMAGE } : ref);
  const source = pictureSource(orOpening(shown.picture), media, own, "full");
  const pictureSize = source ? { w: source.w, h: source.h } : { w: 1600, h: 1000 };
  const stageSource = draftOpen ? enginePicture(orOpening(shown.picture), media, own, "full") : null;
  const tilePicture = enginePicture(orOpening(design.picture), media, own, "tile");

  // ---- links, the draft: a link (#<code>) opens its design; a short link's design is on the stage already; without
  // either the editor opens where it was left (the draft this browser keeps), once your images are read, as it may be
  // on one. The address keeps a link's code until the design changes, then drops it. A link pasted into the open tab
  // applies as a step Undo takes back. A code that can't be read leaves the design as it was, with a message. ----
  const opened = useRef(false);
  // The code the address holds, the code of its design as opened, and whether the stage has shown that design yet.
  const linkCode = useRef<string | null>(null);
  const link = useRef<{ key: string; seen: boolean } | null>(null);
  /** A design made on someone's own picture: say so, and offer yours. */
  const offerOwn = useEffectEvent(() => showToast({ text: ON_OUR_PICTURE, action: { label: "Add a picture", run: () => imageInput.current?.click() } }));
  const applyLink = useEffectEvent((code: string, first: boolean) => {
    const read = openCode(code);
    if (!read) {
      clearAddressDesign();
      linkCode.current = null;
      link.current = null;
      say(first ? "That link’s design couldn’t be read, so the editor opens as usual." : "That link’s design couldn’t be read. Your design is as it was.");
      return false;
    }
    endTrial();
    setPickedId(null);
    if (first) dispatch({ type: "load", design: read.design });
    else {
      const before = latest.current;
      set(read.design);
      if (!read.own) say("Opened the design from the link.", () => set(before));
    }
    if (read.own) offerOwn();
    linkCode.current = code;
    link.current = { key: encodeDesign(read.design), seen: false };
    return true;
  });
  const openFirst = useEffectEvent((code: string | null) => {
    // Someone's link, opened from outside the site (not a reload): the design is theirs to start from.
    const welcome = (own: boolean) => {
      if (own) return offerOwn();
      const visit = performance.getEntriesByType("navigation")[0] as PerformanceNavigationTiming | undefined;
      if (visit?.type !== "reload" && !document.referrer.startsWith(window.location.origin)) say("Shared with you. Make it yours.");
    };
    const shared = share && share !== "missing" ? openCode(share.code) : null;
    if (shared) {
      // The stage has shown it from the start (this runs once your images are read, after the first showing), so it
      // counts as seen: the next change drops the short link, and a reload opens the draft with the edits. A change
      // made before now drops it at once.
      const key = encodeDesign(shared.design);
      if (encodeDesign(latest.current) === key) link.current = { key, seen: true };
      else clearAddressDesign();
      welcome(shared.own);
    } else if (share === "missing") {
      clearAddressDesign();
      say("That link’s design isn’t available any more, so the editor opens as usual.");
    } else if (code) {
      if (applyLink(code, true) && !openCode(code)?.own) welcome(false);
    } else {
      const draft = readDraft(own.map((o) => o.id));
      if (!draft) return;
      dispatch({ type: "load", design: draft.design });
      // the browser let your picture go (cleared storage, or none to keep it in), or was too slow to hand it back: say
      // so, and offer the pictures here
      if (draft.lost) {
        const text = ownLate ? "This browser was slow to hand back your picture, so the design is on an Inspora picture." : "This browser no longer has your picture, so the design is on an Inspora picture.";
        showToast({ text, action: { label: "Choose a picture", run: () => openSection("image") } });
      }
    }
  });
  useEffect(() => {
    if (opened.current || !ownOpened) return;
    opened.current = true;
    openFirst(codeFromHash(window.location.hash));
    setDraftOpen(true);
  }, [ownOpened]);
  useEffect(() => {
    // a link pasted into this tab's address, or the page shown again (Next keeps it) with another link
    const onHashChange = () => {
      const code = codeFromHash(window.location.hash);
      if (opened.current && code && code !== linkCode.current) applyLink(code, false);
    };
    onHashChange();
    window.addEventListener("hashchange", onHashChange);
    return () => window.removeEventListener("hashchange", onHashChange);
  }, []);
  // The address drops the link's code (or the short link) once the design, having been the link's, changes.
  useEffect(() => {
    const shown = link.current;
    if (!opened.current || !shown) return;
    if (encodeDesign(design) === shown.key) shown.seen = true;
    else if (shown.seen) {
      link.current = null;
      linkCode.current = null;
      clearAddressDesign();
    }
  }, [design]);
  useWriteBehind(design, keepDraft, opened);

  // ---- credits: the stage notes a work coming into the design for a few seconds ----
  const credits = useMemo(() => designCredits(design, works), [design, works]);
  const creditLine = lineOf(credits);
  const creditNote = useCreditNote(credits, creditLine);
  const hideCreditNote = creditNote.hide;

  // ---- presets ----
  const presets = useMemo(() => presetItems(works), [works]);
  const after = credits.find((c) => c.kind === "After" || c.kind === "Started from");
  const afterIndex = after ? presets.findIndex((p) => p.post === after.post) : -1;
  const afterWork = after ? works[after.post] : undefined;
  const afterThumb = afterWork?.media?.poster ?? (afterWork?.media?.type === "image" ? afterWork.media.src : undefined);
  const openViewer = useCallback((at: number) => {
    endTrial();
    setViewer(at);
    hideCreditNote();
    requestAnimationFrame(() => backButton.current?.focus());
  }, [endTrial, hideCreditNote]);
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
    if (top) change({ kind: "swap-preset", layer: top.id, preset: next.id });
    else {
      const id = newId("l");
      if (!toggleSource(now, { preset: next.id }, id).added) return say(MAX_LAYERS_SAID);
      change({ kind: "source", source: { preset: next.id }, id });
      setPickedId(id);
    }
    const index = presets.indexOf(next);
    requestAnimationFrame(() => document.querySelectorAll("#sidebar-view-presets-panel [role=option]")[index]?.scrollIntoView({ block: "nearest" }));
  };

  // ---- saving: Save keeps the design under the sidebar's Saved, in the account; the bookmark fills while what's on
  // the stage is saved, and pressing it then takes it out again (with Undo), as saving a post does on Inspora ----
  const onMoved = useCallback((count: number) => say(count === 1 ? "Moved the design saved in this browser into your account." : `Moved ${count} designs saved in this browser into your account.`), [say]);
  const saved = useSavedDesigns(account, onMoved);
  const browserSaves = useSyncExternalStore(noSubscription, mockupSaveCount, () => 0);
  // each saved design's key once a list, so a drag reads only the stage's
  const savedKeys = useMemo(() => new Map([...saved.items].reverse().map((s) => [designKey(s.design), s])), [saved.items]);
  const savedMatch = useMemo(() => savedKeys.get(designKey(design)), [design, savedKeys]);
  const keepSaved = useCallback((name: string, next: Design) => {
    say(`Saved as “${name}”`);
    void saved.save(name, next).then((failure) => failure && say(savedFailureText(failure, `save “${name}”`)));
  }, [saved, say]);
  const removeSaved = useCallback((item: SavedDesign) => {
    if (!item.id) return say(`Still saving “${item.name}”. Try again in a moment.`);
    const at = Math.max(0, saved.items.findIndex((s) => s.key === item.key));
    void saved.remove(item).then((failure) => failure && failure !== "missing" && say(savedFailureText(failure, `remove “${item.name}”`)));
    showToast({
      text: `Removed “${item.name}”`,
      undo: () => {
        void saved.save(item.name, item.design, { item, at }).then((failure) => failure && say(savedFailureText(failure, `restore “${item.name}”`)));
        showToast({ text: `Restored “${item.name}”` });
      },
    });
  }, [saved, say, showToast]);
  const renameSaved = useCallback((item: SavedDesign, name: string) => {
    if (!item.id) return say(`Still saving “${item.name}”. Try again in a moment.`);
    void saved.rename(item, name).then((failure) => failure && say(savedFailureText(failure, `rename “${item.name}”`)));
  }, [saved, say]);
  const saveDesign = useCallback(() => {
    if (savedMatch) return removeSaved(savedMatch);
    if (!account.userId) {
      // Signed out: sign in over the page, then the design is saved on coming back (held for this tab, and the draft).
      if (!account.loaded) return say("Checking your sign-in. Try again in a moment.");
      if (!account.signIn) return say("Saving designs needs an Inspora sign-in, which this site doesn’t have.");
      holdSaveForSignIn(design);
      keepDraft(design);
      account.signIn();
      return;
    }
    keepSaved(savedName(design, saved.items), design);
  }, [account, design, keepSaved, removeSaved, saved.items, savedMatch, say]);
  // A design held for saving while its owner signed in is saved once their saved designs have loaded.
  const saveHeld = useEffectEvent(() => {
    const held = takeHeldSave();
    if (!held) return;
    const already = savedKeys.get(designKey(held));
    if (already) return say(`Already saved as “${already.name}”`);
    keepSaved(savedName(held, saved.items), held);
  });
  useEffect(() => {
    // The held design waits in this tab's storage, outside React; it's taken once the account's list is here.
    if (account.userId && saved.status === "ready") saveHeld();
  }, [account.userId, saved.status]);
  /**
   * A saved design as opening it keeps it: on the picture you have now, centred unless it is the picture it was saved
   * on; one made on a picture of yours comes back on it while this browser still has it. Hovering it tries the same.
   */
  const savedAsOpened = useCallback((item: SavedDesign): Design => {
    const now = latest.current.picture;
    const back = item.design.picture.kind === "own" && own.some((o) => o.id === item.design.picture.id);
    const same = item.design.picture.kind === now.kind && item.design.picture.id === now.id;
    return back ? item.design : { ...item.design, picture: now, framing: same ? item.design.framing : CENTRED };
  }, [own]);
  const loadSaved = useCallback((item: SavedDesign) => {
    set(savedAsOpened(item));
    setPickedId(null);
  }, [savedAsOpened, set]);
  const trySaved = useCallback((item: SavedDesign) => tryOn(item.name, savedAsOpened(item)), [savedAsOpened, tryOn]);

  // ---- sections and sidebars ----
  const library = useSidebarState({ id: "sidebar", name: "effects", onHide: endTrial, focusOnShow: () => searchRef.current });

  // ---- the sidebar's effects and presets: a click adds one as a new layer on top, and Adjust shows it; a click on
  // one already in takes it out ----
  const remember = (id: string) => RECENT.write([id, ...RECENT.read().filter((x) => x !== id)]);
  const toggleFavourite = useCallback((id: string) => {
    const list = FAVOURITES.read();
    FAVOURITES.write(list.includes(id) ? list.filter((x) => x !== id) : [id, ...list]);
  }, []);
  // a tile's name in the messages, as on the tile: a preset's own, else its effect's
  const sourceName = (from: LayerSource) => ("preset" in from ? (presetName(from.preset) ?? "the preset") : layerName({ effect: from.effect }));
  const trySource = (from: LayerSource) => {
    // with four layers there's no room for another, so there's nothing to try
    const { design: next, added, removed } = toggleSource(latest.current, from, "l-trying");
    if (added || removed.length) tryOn(sourceName(from), next, removed.length > 0);
  };
  const pickSource = (from: LayerSource): "added" | "removed" | "full" => {
    const before = latest.current;
    const id = newId("l");
    const { added, removed } = toggleSource(before, from, id);
    if (!added && !removed.length) {
      say(MAX_LAYERS_SAID);
      return "full";
    }
    change({ kind: "source", source: from, id });
    if (removed.length) {
      // the other layers stay, and so does the panel showing; the layer picked comes back with an undo
      const picked = layer?.id ?? null;
      const back = removed.map((l) => ({ layer: l, at: before.layers.indexOf(l) }));
      say(`Removed ${sourceName(from)}`, () => putBackLayers(back, picked));
      return "removed";
    }
    setPickedId(id);
    setFresh(id);
    if ("effect" in from) remember(from.effect);
    // the new layer is the list's first row: an Adjust already open goes back up to it
    if (section === "adjust") panelScroll.current?.scrollTo({ top: 0, behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
    openSection("adjust");
    // below 1200px the sidebar was the tab just left: the focus goes on to the new layer rather than being lost
    requestAnimationFrame(() => {
      if (document.activeElement === document.body) panelScroll.current?.querySelector<HTMLElement>(`[data-layer="${id}"] button`)?.focus({ preventScroll: true });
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
    // dark words on a light picture, white on a dark one: read from the picture on the stage where the block goes
    const { text } = addText(latest.current, stageLight(stageRef.current, newTextY(latest.current)));
    if (!text) return say("Up to 4 text blocks.");
    change({ kind: "add-text", text });
    setSelectedText(text.id);
    openSection("text");
    requestAnimationFrame(() => textArea.current?.select());
  }, [change, openSection, say]);
  const deleteText = useCallback((id: string) => {
    const { texts } = latest.current;
    const at = texts.findIndex((t) => t.id === id);
    if (at < 0) return;
    const text = texts[at];
    // the focus goes on to the next block, or the one before, where it was: on the picture (else the picture itself),
    // or in the Text panel's tabs (else Add text)
    const next = texts[at + 1] ?? texts[at - 1];
    const onStage = Boolean(stageRef.current?.contains(document.activeElement));
    change({ kind: "remove-text", text: id });
    setSelectedText(null);
    say("Deleted the text block", () => {
      // put back where it was, keeping what changed since
      const now = latest.current;
      if (restoreText(now, text, at) === now) {
        // back already (Undo in the toolbar got there first), or no room for it
        if (!now.texts.some((t) => t.id === id)) say("Up to 4 text blocks.");
        return;
      }
      change({ kind: "restore-text", text, at });
      setSelectedText(id);
    });
    const picture = () => stageRef.current?.querySelector('[role="application"]');
    focusSoon(
      onStage
        ? [() => next && stageRef.current?.querySelector(`[data-text="${next.id}"]`), picture]
        : [() => next && document.querySelector(`[data-text-tab="${next.id}"]`), () => document.querySelector("[data-add-text]"), picture],
    );
  }, [change, say]);

  // ---- your images: picked, dropped or pasted; checked off the page and kept in this browser, never sent ----
  const addOwn = useCallback(async (file: File) => {
    const outcome = await addKept(file);
    if (!outcome) return;
    if (!outcome.ok) return say(outcome.problem.message);
    const { image, duplicate, scaled, problem } = outcome;
    if (!(latest.current.picture.kind === "own" && latest.current.picture.id === image.id)) change({ kind: "picture", picture: { kind: "own", id: image.id }, phone });
    // one line: what matters most first
    const lasts = problem === "full" ? "This browser’s storage is full, so your picture lasts only until you leave the page." : problem ? "This browser doesn’t keep pictures, so yours lasts only until you leave the page." : null;
    const said = lasts ?? (scaled ? scaledNote(scaled) : duplicate ? "That picture is already in Your images." : null);
    if (said) say(said);
  }, [addKept, change, phone, say]);
  const choosePicture = useCallback((ref: PictureRef) => {
    // the picture in use, chosen again, keeps its framing
    if (ref.kind === latest.current.picture.kind && ref.id === latest.current.picture.id) return;
    change({ kind: "picture", picture: ref, phone });
  }, [change, phone]);
  const removeOwn = useCallback((id: string) => {
    if (!own.some((o) => o.id === id)) return;
    if (latest.current.picture.kind === "own" && latest.current.picture.id === id) change({ kind: "picture", picture: { kind: "library", id: OPENING_IMAGE } });
    void removeKept(id);
    say("Removed your image");
  }, [change, own, removeKept, say]);
  useEffect(() => {
    // a pasted file, whatever it says it is: the intake knows a picture by its bytes
    const onPaste = (event: ClipboardEvent) => {
      const target = event.target as HTMLElement | null;
      if (target?.closest("input, textarea, [contenteditable=true]")) return;
      const file = event.clipboardData?.files[0];
      if (!file) return;
      event.preventDefault();
      void addOwn(file);
    };
    window.addEventListener("paste", onPaste);
    return () => window.removeEventListener("paste", onPaste);
  }, [addOwn]);
  // Colours from the picture's tile, for the Colours tab
  const coloursFromPicture = async () => {
    const tile = pictureSource(latest.current.picture, media, own, "tile");
    try {
      return tile ? await pictureColours(tile.url) : null;
    } catch {
      say("Your picture’s colours couldn’t be read.");
      return null;
    }
  };

  // ---- colours: R shuffles the picked layer's, readable, as the Colours panel's Shuffle ----
  const shuffle = useCallback(() => {
    const picked = layer;
    const effect = picked ? effectById(picked.effect) : undefined;
    if (!picked || !effect || effect.ownColours) return say(picked ? `${effect?.name ?? "This effect"} keeps your picture’s colours.` : "Add an effect to shuffle its colours.");
    const next = shuffleChange(effect, picked);
    if (next.kind === "colours" && !Object.keys(next.values).length) return say(`${effect.name} keeps your picture’s colours here.`); // its colours are fixed for these settings
    change(next);
  }, [change, layer, say]);

  // ---- full screen ----
  const fullscreenRefused = useCallback(() => say("Full screen isn’t available here."), [say]);
  const screen = useFullscreen(stageRef, fullscreenRefused);
  const fullscreen = screen.on;
  const centre = useCallback(() => change({ kind: "framing", framing: CENTRED }), [change]);
  // the design keeps the zoom asked for; the stage fits the picture's centre to it where it draws
  const zoomBy = useCallback((factor: number) => change({ kind: "framing", framing: { ...latest.current.framing, zoom: latest.current.framing.zoom * factor } }), [change]);

  // ---- the keys ----
  // While a layer's mask is painted, a press on the picture paints; Move (or Escape) lets it move the picture again.
  const paintsMask = section === "adjust" && layer !== null && viewer === null && !comparing && layer.mask.kind === "paint" && painting.mode !== "move";
  // Single keys pause while a menu, the pictures sheet or the viewer is open, and while the focus is in a menu (a
  // setting's, the fonts), a dialog or a colour picker, where letters are the menu's own; R also while Export shows,
  // where a shuffle would change what's being exported (as Backgrounds does).
  const keysPaused = (key: string, target: HTMLElement) =>
    frameOpen || variationsOpen || keysOpen || sheetOpen || viewer !== null || Boolean(target.closest(`[role="dialog"], dialog, .${CSS.escape(styles.colourEditor)}`)) || (key === "r" && section === "export" && panelShown);
  const tipsOff = useTipsOff();
  useEditorKeys({
    save: saveDesign,
    step,
    single: (key, event) => {
      const target = event.target as HTMLElement;
      if (keysPaused(key, target)) return;
      const onPage = target === document.body || Boolean(target.closest("[data-stage]"));
      if (key === "t") addTextBlock();
      else if (key === "r") shuffle();
      else if (key === "v") setVariationsOpen(true);
      else if (key === "z") {
        // the zoom clip: Export, on Video
        setExportChoice((choice) => (choice.kind === "video" ? choice : { ...choice, kind: "video" }));
        openSection("export");
      } else if (key === "escape" && paintsMask) setPainting((now) => ({ ...now, mode: "move" }));
      else if (key === "c") setComparing(true);
      else if (key === "f" && canGoFullscreen()) {
        event.preventDefault();
        screen.toggle();
      } else if (key === "0") centre();
      else if (key === "+" || key === "=") zoomBy(1.25);
      else if (key === "-" || key === "_") zoomBy(0.8);
      else if (key === "?") setKeysOpen(true);
      else if (key === "/" && searchRef.current?.offsetParent) {
        event.preventDefault();
        searchRef.current.focus();
      } else if ((key === "delete" || key === "backspace") && chosenText && onPage) {
        event.preventDefault();
        deleteText(chosenText);
      } else if ((key === "arrowright" || key === "arrowleft") && target === document.body) {
        event.preventDefault();
        stepPreset(key === "arrowright");
      }
    },
  });
  // Compare holds while C is down
  useEffect(() => {
    const up = (event: KeyboardEvent) => event.key.toLowerCase() === "c" && setComparing(false);
    const blur = () => setComparing(false);
    window.addEventListener("keyup", up);
    window.addEventListener("blur", blur);
    return () => {
      window.removeEventListener("keyup", up);
      window.removeEventListener("blur", blur);
    };
  }, []);

  // ---- Variations and Remix ----
  const palettes = useMemo(() => publicPalettes(works), [works]);
  const takes = useMemo(() => (variationsOpen ? variations(design, variationSeed, { layer: layer?.id, palettes }) : []), [variationsOpen, design, variationSeed, layer?.id, palettes]);
  const closeFrame = useCallback(() => setFrameOpen(false), []);
  const closeKeys = useCallback(() => setKeysOpen(false), []);
  const closeVariations = useCallback(() => {
    setVariationsOpen(false);
    endTrial();
  }, [endTrial]);
  const doRemix = (event: ReactMouseEvent<HTMLElement>) => {
    turn(event, 144);
    set(remix(latest.current, Math.floor(Math.random() * 2 ** 31), remixPalettes(works)));
    setPickedId(null);
  };

  // ---- the stage's tool: paint or place the picked layer's mask while Adjust is open, else frame the picture ----
  const tool: StageTool =
    paintsMask && layer
      ? { kind: "paint", layer: layer.id, brush: painting.brush, erase: painting.mode === "erase" }
      : section === "adjust" && layer && viewer === null && !comparing && layer.mask.kind === "spot"
        ? { kind: "spot", layer: layer.id }
        : FRAME_TOOL;
  const onSelectText = useCallback((id: string | null) => {
    setSelectedText(id);
    if (id) openSection("text");
  }, [openSection]);
  const onText = useCallback((id: string, patch: Partial<TextBlock>, live: boolean) => change({ kind: "text", text: id, patch }, live), [change]);
  const onEditText = useCallback((id: string) => {
    setSelectedText(id);
    openSection("text");
    requestAnimationFrame(() => textArea.current?.focus());
  }, [openSection]);
  const onFraming = useCallback((framing: Framing, live: boolean) => change({ kind: "framing", framing }, live), [change]);
  const onMask = useCallback((id: string, mask: Partial<Mask>) => change({ kind: "mask", layer: id, mask }, true), [change]);
  const onStroke = useCallback((id: string, stroke: Stroke) => change({ kind: "stroke", layer: id, stroke }, true), [change]);

  const api: EditorApi = {
    design,
    change,
    commit,
    cancel,
    layer,
    pickLayer,
    putBackLayers,
    tryOn,
    leaveTrial,
    endTrial,
    say,
    phone,
    tilePicture,
    works,
  };
  // a saved design's tile: on its own picture while this device has it, else on the picture now
  const savedPicture = (d: Design) => enginePicture(d.picture, media, own, "tile") ?? tilePicture;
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
    signIn: account.signIn,
    browserSaves,
    onRename: renameSaved,
    savedPicture,
    onSave: saveDesign,
    onRemoveSaved: removeSaved,
    onLoadSaved: loadSaved,
    onTrySaved: trySaved,
    onViewPreset: (id) => openViewer(Math.max(0, presets.findIndex((p) => p.id === id))),
    searchRef,
  });

  // ---- Copy link. Signed in: a short link (/s/<id>) whose preview shows the design on X, WhatsApp and Slack, made on
  // the server from a picture drawn here from the design's code; while it's made the clipboard waits (Safari copies
  // only straight from the click), and if it can't be made the long link goes in its place. Signed out: the long link
  // (#<code>), which opens this design for anyone. A design on a picture of yours links to the design alone: the code
  // never names your picture. Where the clipboard is refused, the link goes in the address bar to copy from there. ----
  const [linkBusy, setLinkBusy] = useState(false);
  // Short links made in this visit, by design code: copying the same design again gives the same link at once.
  const [shortLinks] = useState(() => new Map<string, string>(share && share !== "missing" ? [[share.code, `${TOOL_PATH}/s/${share.id}`]] : []));
  const copyLinkNow = useCallback(async () => {
    if (linkBusy) return;
    const code = storeCode(latest.current);
    const short = Boolean(account.userId);
    const known = shortLinks.get(code);
    if (short && !known) setLinkBusy(true);
    const { copied, path, failure } = await copyLink({
      tool: "effects",
      code,
      toolPath: TOOL_PATH,
      short,
      known,
      preview: () => sharePreview(code, media),
      waitMs: SHORT_LINK_WAIT_MS,
      onMade: (made) => shortLinks.set(code, made),
    });
    setLinkBusy(false);
    if (copied) return say(linkCopiedText(failure, short));
    // The address holds the link until the design changes.
    window.history.replaceState(window.history.state, "", path);
    linkCode.current = path.includes("#") ? code : null;
    link.current = { key: encodeDesign(latest.current), seen: true };
    say("Couldn’t copy here, so the link is in the address bar.");
  }, [account.userId, linkBusy, media, say, shortLinks]);

  // ---- export ----
  // the export draws the design as it is kept, never one being tried
  const exportRef = orOpening(design.picture);
  const exportSize = pictureSource(exportRef, media, own, "full") ?? { w: pictureSize.w, h: pictureSize.h };
  const exportPicture = enginePicture(exportRef, media, own, "full");
  const exportOpen = section === "export" && panelShown;
  const videoOpen = exportOpen && exportChoice.kind === "video" && viewer === null;
  // A phone's first job on the first screen, as in his build: "Use your photo" on the stage until a picture of yours is
  // in; not over a mask being painted, the zoom clip's box, a credit, or a text block in its corner.
  const textInCorner = design.texts.some((t) => t.text.trim() && t.y > 0.68 && t.x - t.width / 2 < 0.45);
  const usePhotoShown =
    phone && ownOpened && !own.length && design.picture.kind !== "own" && !adding && !fullscreen && viewer === null && !comparing && !trial && !videoOpen && !paintsMask && !creditNote.shown && !textInCorner;
  const aimKey = exportPicture?.key ?? "";
  const aim = aimed?.key === aimKey ? aimed.aim : defaultAim({ x: 0.5, y: 0.5 });
  const exporter = useEffectsExport({
    design,
    choice: exportChoice,
    credits,
    open: exportOpen,
    picture: exportPicture,
    pictureSize: { w: exportSize.w, h: exportSize.h },
    stageRatio,
    media,
    aim,
    say,
  });
  const code = useCodeExport({ design, credits, choice: exportChoice, open: exportOpen && (exportChoice.kind === "code" || exportChoice.kind === "prompt"), picture: exportPicture, media, say });
  // a new picture's box starts around its detail, as the frame shows it
  const tileUrl = pictureSource(exportRef, media, own, "tile")?.url ?? null;
  const aimFrom = useRef({ design, stageRatio, size: exportSize });
  useLayoutEffect(() => {
    aimFrom.current = { design, stageRatio, size: exportSize };
  });
  const needsAim = videoOpen && aimed?.key !== aimKey && tileUrl !== null;
  useEffect(() => {
    if (!needsAim || !tileUrl) return;
    let live = true;
    const { design, stageRatio, size } = aimFrom.current;
    const box = { w: stageRatio, h: 1 };
    void startingAim(tileUrl, size, box, fitFraming(design.framing, box, size)).then((found) => {
      if (live) setAimed({ key: aimKey, aim: found ?? defaultAim({ x: 0.5, y: 0.5 }) });
    });
    return () => {
      live = false;
    };
  }, [needsAim, tileUrl, aimKey]);
  // Play stops when Video closes
  const stillPlaying = playing && videoOpen;

  // ⌘C or Ctrl+C copies the picture, as Export's Copy image does, while no text is selected and the focus isn't in a
  // field (selected text still copies as text), and no menu or sheet is open
  const onCopyKey = useEffectEvent((event: KeyboardEvent) => {
    if (event.defaultPrevented || !(event.metaKey || event.ctrlKey) || event.shiftKey || event.altKey || event.repeat || event.key.toLowerCase() !== "c") return;
    const target = event.target as HTMLElement | null;
    if (target?.closest("input:not([type=range]):not([type=checkbox]):not([type=radio]), textarea, select, [contenteditable]:not([contenteditable=false])")) return;
    if (target && keysPaused("c", target)) return;
    if (String(window.getSelection() ?? "")) return;
    event.preventDefault();
    exporter.copyPicture();
  });
  useEffect(() => {
    const down = (event: KeyboardEvent) => onCopyKey(event);
    window.addEventListener("keydown", down);
    return () => window.removeEventListener("keydown", down);
  }, []);

  // ---- what each tab shows ----
  const panelTop: ReactNode =
    section === "effects" ? sidebar.top : section === "export" ? <div className={styles.panelTop}><ExportKinds value={exportChoice.kind} onChange={(kind) => setExportChoice({ ...exportChoice, kind })} /></div> : null;
  const body: Record<Section, () => ReactNode> = {
    effects: () => sidebar.body,
    image: () => <ImagePanel api={api} media={media} own={own} adding={adding} onPickFile={() => imageInput.current?.click()} onUse={choosePicture} onRemoveOwn={removeOwn} onViewAll={() => setSheetOpen(true)} />,
    adjust: () => <AdjustPanel api={api} fresh={fresh} painting={painting} setPainting={setPainting} />,
    colours: () => <ColoursPanel api={api} onFromImage={coloursFromPicture} />,
    text: () => <TextPanel api={api} selected={chosenText} onSelect={setSelectedText} textArea={textArea} onAdd={addTextBlock} onDelete={deleteText} boxes={textBoxes} aspect={stageRatio} media={media} />,
    export: () => (
      <>
        <ExportOptions
          design={design}
          picture={exportSize}
          stageRatio={stageRatio}
          choice={exportChoice}
          onChange={setExportChoice}
          exporter={exporter}
          credits={creditLine}
          code={code}
          aim={aim}
          playing={stillPlaying}
          onPlay={() => setPlaying(!stillPlaying)}
        />
        {phone ? <ExportMore choice={exportChoice} exporter={exporter} code={code} phone onCopyLink={copyLinkNow} copyingLink={linkBusy} /> : null}
      </>
    ),
  };

  const pickFrame = (frame: Frame) => {
    change({ kind: "frame", frame });
    setFrameOpen(false);
    frameTrigger.current?.focus();
  };
  const frameOption = (frame: Frame, name: string, use: string) => (
    <button key={frame} type="button" role="radio" aria-checked={design.frame === frame} tabIndex={design.frame === frame ? 0 : -1} onClick={() => pickFrame(frame)}>
      <span className={styles.glyphBox}><FrameGlyph frame={frame} picture={pictureSize} /></span>
      <span className={styles.frameText}>{name}<small>{use}</small></span>
    </button>
  );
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
  const centred = design.framing.zoom === 1 && design.framing.x === 0 && design.framing.y === 0;

  return (
    <main
      className={`${styles.editor} ${fx.editor}`}
      data-phone={phone || undefined}
      data-wide={wide || undefined}
      data-library-hidden={(wide && !library.open) || undefined}
      data-panel-hidden={!panelShown || undefined}
      data-exporting={section === "export" || undefined}
      data-tips-off={tipsOff || undefined}
      // A file dropped anywhere on the tool is taken as your image; otherwise the browser would open the file in the editor's place.
      onDragOver={(event) => {
        if (event.defaultPrevented || !event.dataTransfer.types.includes("Files")) return;
        event.preventDefault();
        event.dataTransfer.dropEffect = "copy";
      }}
      onDrop={(event) => {
        if (event.defaultPrevented || !event.dataTransfer.types.includes("Files")) return;
        event.preventDefault();
        const file = event.dataTransfer.files[0];
        if (file) void addOwn(file);
      }}
    >
      <h1 className={styles.srOnly}>Image Effects</h1>
      <input ref={imageInput} type="file" accept={ACCEPTED.join(",")} hidden onChange={(event) => {
        const file = event.target.files?.[0];
        event.target.value = "";
        if (file) void addOwn(file);
      }} />

      {wide ? (
        <Sidebar sidebar={library} title="Effects" top={sidebar.top}>
          {sidebar.body}
        </Sidebar>
      ) : null}

      {/* The picture's toolbar: history and compare on the left, the frame in the middle, takes, Save and full screen on the right. */}
      <div className={styles.toolbar} role="toolbar" aria-label="Design">
        <div className={styles.toolGroup}>
          {wide && !library.open ? <ShowSidebarButton sidebar={library} /> : null}
          <UndoRedo apple={apple} canUndo={canUndo(steps)} canRedo={canRedo(steps)} onStep={step} />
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
          <Picker open={frameOpen} onClose={closeFrame} title="Frame" description="Export sizes follow the frame." className={`${styles.popMenu} ${styles.popFrame}`} returnFocus={frameTrigger} bare>
            <div className={styles.frameMenu}>
              <div className={styles.frameCols} role="radiogroup" aria-label="Frame" onKeyDown={moveRadio}>
                {phone ? null : <MenuHighlight rows='[role="radio"]' />}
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
          <SaveButton apple={apple} savedAs={savedMatch?.name ?? null} onClick={saveDesign} />
          {phone ? null : <FullscreenButton screen={screen} inToolbar />}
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
                <Tile source={tilePicture} layers={take.layers} className={styles.tileThumb} width={160} height={112} />
                <span className={styles.tileName}>Take {i + 1}</span>
              </Option>
            ))}
          </OptionGroup>
          <button type="button" className={`${styles.secondary} ${fx.another}`} onClick={(event) => { turn(event, 180); setVariationSeed((s) => s + 1); }}>
            <Shuffle size={14} aria-hidden="true" />Another six
          </button>
        </Picker>
      </div>

      <div className={`${styles.work} ${fx.work}`}>
        <StageFrame
          frameRef={stageRef}
          screen={screen}
          data-stage
          dropHint="Drop an image to use it"
          onFile={(file) => void addOwn(file)}
          stage={
            <Stage
              design={shown}
              source={stageSource}
              still={source?.url ?? null}
              pictureSize={pictureSize}
              media={media}
              onBoxes={setTextBoxes}
              plain={comparing}
              live={steps.dragBase !== null}
              tool={tool}
              selectedText={chosenText}
              onSelectText={onSelectText}
              onText={onText}
              onEditText={onEditText}
              onFraming={onFraming}
              onMask={onMask}
              onStroke={onStroke}
              onCommit={commit}
              onCancel={cancel}
              onShape={setStageRatio}
            >
              {videoOpen && !comparing && !trial ? (
                <AimBox aim={aim} onAim={(next) => setAimed({ key: aimKey, aim: next })} playing={stillPlaying} move={exportChoice.move} seconds={exportChoice.seconds} onPlayed={() => setPlaying(false)} />
              ) : null}
            </Stage>
          }
        >
          {trial && !fullscreen ? (
            <TryingNote trial={trial} />
          ) : comparing ? (
            <p className={styles.trying} aria-hidden="true"><b>Your picture</b><span>Let go to see the design</span></p>
          ) : null}
          {viewer !== null ? (
            // Use this preset puts it in, In use takes it out, and the stage shows the design; with no room it stays
            <PresetViewer items={presets} at={viewer} onAt={setViewer} onUse={(id) => pickSource({ preset: id }) !== "full" && closeViewer()} onClose={closeViewer} api={api} backRef={backButton} />
          ) : null}
          {/* the picture's corner controls sit on the picture's own corner, not the stage's, whatever its frame */}
          <div className={fx.onPicture} style={{ "--ratio": stageRatio } as CSSProperties}>
            {viewer !== null ? null : phone || (afterWork && afterIndex >= 0) || !centred ? (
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
                    <FullscreenButton screen={screen} />
                  </>
                ) : null}
              </div>
            ) : null}
            {usePhotoShown ? (
              <button type="button" className={fx.usePhoto} onClick={() => imageInput.current?.click()}>
                <ImagePlus size={16} strokeWidth={1.75} aria-hidden="true" />
                Use your photo
              </button>
            ) : null}
          </div>
          {viewer === null && !fullscreen ? (
            <StageCredit note={creditNote} />
          ) : null}
          <p className={styles.srOnly} aria-live="polite">{creditLine}</p>
        </StageFrame>
      </div>

      <Rail sections={sections} label="Edit the picture" phone={phone} className={fx.rail} count={(id) => (id === "adjust" ? design.layers.length : id === "text" ? design.texts.length : 0)}>
        {/* at the rail's foot on a computer (user, 2026-12-08); the sheet still opens over the stage */}
        {!phone ? (
          <button ref={keysTrigger} type="button" className={fx.railKeys} aria-label="Keyboard shortcuts" aria-haspopup="dialog" aria-expanded={keysOpen} data-tip="Keyboard shortcuts · ?" onClick={() => setKeysOpen(!keysOpen)}>
            <Keyboard size={18} strokeWidth={1.75} aria-hidden="true" />
          </button>
        ) : null}
      </Rail>

      <Panel
        sections={sections}
        phone={phone}
        top={panelTop}
        scrollRef={panelScroll}
        sectionsClassName={section === "image" && !phone ? fx.footFade : undefined}
        exportKind={exportChoice.kind}
        foot={
          <>
            {section === "export" ? <ExportActions choice={exportChoice} exporter={exporter} code={code} phone={phone} more={!phone} onCopyLink={copyLinkNow} copyingLink={linkBusy} /> : null}
            {section === "image" && !phone ? <ViewAllFoot onViewAll={() => setSheetOpen(true)} /> : null}
          </>
        }
      >
        {body[section]()}
      </Panel>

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

      <ToastPill toast={toast} shown={toastShown} pillRef={toastRef} overViewer={viewer !== null} />
      {/* the ring on a layer just added, for screen readers */}
      <p className={styles.srOnly} role="status">{freshName ? `Added ${freshName} on top` : ""}</p>
    </main>
  );
}
