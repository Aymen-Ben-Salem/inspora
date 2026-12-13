"use client";

import { Fragment, memo, startTransition, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { ImagePlus, X } from "lucide-react";
import { deviceHints } from "@/features/tools/effects/engine/client";
import { deviceClass, fitWithin, limitsFor } from "@/features/tools/effects/engine/limits";
import { LIBRARY, LIBRARY_SERIES, type LibraryImage, type LibrarySeries, libraryUrl } from "@/features/tools/effects/library";
import { scaledNote } from "@/features/tools/effects/pictures/intake";
import { fold, searchWords } from "@/features/tools/search";
import { Group, Option, OptionGroup } from "../picker";
import styles from "../tools.module.css";
import { SearchField } from "../panel";
import type { EditorApi } from "./editor-api";
import type { OwnImage } from "./pictures";
import { focusSoon } from "./focus";
import fx from "./effects.module.css";

type Props = {
  api: EditorApi;
  media: string;
  own: readonly OwnImage[];
  /** A picture is being checked and opened. */
  adding: boolean;
  onPickFile: () => void;
  onUse: (ref: EditorApi["design"]["picture"]) => void;
  onRemoveOwn: (id: string) => void;
  onViewAll: () => void;
};

/** The longest side this device works on, as the engine's limits give it (before any GPU limit). */
let deviceSide: number | null = null;
const workingSide = () => (deviceSide ??= limitsFor(deviceClass(deviceHints())).maxSide);

/**
 * The Image tab: Upload and your images in one grid, then every Inspora picture in one list, pictures only (their
 * names are in View all). View all opens them by series; on a computer it is pinned under the panel (ViewAllFoot),
 * on a phone it floats over the list's foot. Your images have no names here: none is kept (pictures.tsx).
 */
export function ImagePanel({ api, media, own, adding, onPickFile, onUse, onRemoveOwn, onViewAll }: Props) {
  const ref = api.design.picture;
  const inLibrary = ref.kind === "library" && LIBRARY.some((image) => image.id === ref.id);
  const inUse = ref.kind === "own" ? own.find((image) => image.id === ref.id) : undefined;
  const used = inUse ? fitWithin(inUse.w, inUse.h, workingSide()) : null;
  const grid = useRef<HTMLUListElement>(null);
  // the focus goes on to the next of your images, or the one before, or Upload
  const remove = (at: number) => {
    const next = own[at + 1] ?? own[at - 1];
    onRemoveOwn(own[at].id);
    focusSoon([() => next && grid.current?.querySelector(`[data-own="${next.id}"]`), () => grid.current?.querySelector("[data-upload]")]);
  };
  return (
    <>
      <Group title="Your images">
        <ul ref={grid} className={fx.ownGrid} aria-label="Your images">
          <li>
            {/* past 12, the oldest makes room */}
            <button type="button" className={fx.addTile} aria-label="Upload an image: pick, drop or paste one" aria-busy={adding || undefined} disabled={adding} onClick={onPickFile} data-upload>
              <ImagePlus size={18} strokeWidth={1.75} aria-hidden="true" />
              <span>{adding ? "Opening…" : "Upload"}</span>
            </button>
          </li>
          {own.map((image, i) => (
            <li key={image.id}>
              <button type="button" className={fx.ownTile} data-own={image.id} aria-pressed={ref.kind === "own" && ref.id === image.id} aria-label={`Use your image ${i + 1}, ${image.w} × ${image.h}`} onClick={() => onUse({ kind: "own", id: image.id })}>
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={image.tileUrl} alt="" />
              </button>
              <button type="button" className={`${styles.savedRemove} ${fx.ownRemove}`} aria-label={`Remove your image ${i + 1}`} onClick={() => remove(i)}>
                <X size={12} strokeWidth={2.25} aria-hidden="true" />
              </button>
            </li>
          ))}
        </ul>
        {inUse && used && used.width < inUse.w ? <p className={styles.note}>{scaledNote(used)}</p> : null}
        <p className={styles.note}>Stays on this device.</p>
      </Group>
      <div className={fx.libraryList}>
        <LibraryList media={media} current={inLibrary ? ref.id : null} onUse={onUse} onPreviewEnd={api.leaveTrial} />
        {api.phone ? (
          <button type="button" className={fx.viewAllPill} aria-haspopup="dialog" onClick={onViewAll}>View all</button>
        ) : null}
      </div>
    </>
  );
}

/** The pictures drawn with the tab, and how many more each frame after it, so opening it holds nothing up. */
const FIRST = 36;
const MORE = 120;

type ListProps = { media: string; current: string | null; onUse: (ref: { kind: "library"; id: string }) => void; onPreviewEnd: () => void };

/**
 * The 513 Inspora pictures in the Image tab: the first rows with the tab (and down to the picture in use), the rest a
 * frame at a time; drawn again only when the picture in use changes, not with every change to the design (a drag on
 * the stage while the tab is open). The functions given are read when used.
 */
const LibraryList = memo(function LibraryList({ media, current, ...actions }: ListProps) {
  const latest = useRef(actions);
  useLayoutEffect(() => {
    latest.current = actions;
  });
  const [previewEnd] = useState(() => () => latest.current.onPreviewEnd());
  const [drawn, setDrawn] = useState(FIRST);
  useEffect(() => {
    if (drawn >= LIBRARY.length) return;
    const frame = requestAnimationFrame(() => startTransition(() => setDrawn((n) => n + MORE)));
    return () => cancelAnimationFrame(frame);
  }, [drawn]);
  const upTo = Math.max(drawn, current ? LIBRARY.findIndex((image) => image.id === current) + 1 : 0);
  return (
    <OptionGroup label="Inspora pictures" columns="small" onPreviewEnd={previewEnd}>
      {LIBRARY.slice(0, upTo).map((image, i) => (
        <Option key={image.id} label={image.title} selected={current === image.id} focusable={current ? current === image.id : i === 0} onSelect={() => latest.current.onUse({ kind: "library", id: image.id })}>
          {/* CORS, as the effect tiles load these same pictures to draw on: one download serves both */}
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img className={`${styles.tileThumb} ${fx.libraryThumb}`} src={libraryUrl(media, image.id, "tile")} alt="" crossOrigin="anonymous" loading="lazy" decoding="async" />
        </Option>
      ))}
    </OptionGroup>
  );
}, (a, b) => a.media === b.media && a.current === b.current);

/** View all, pinned under the Image tab on a computer, in ink (user, 2026-12-08). */
export function ViewAllFoot({ onViewAll }: { onViewAll: () => void }) {
  return (
    <div className={styles.panelFoot}>
      <button type="button" className={styles.primary} aria-haspopup="dialog" onClick={onViewAll}>View all pictures</button>
    </div>
  );
}

type SheetProps = {
  open: boolean;
  onClose: () => void;
  media: string;
  /** The library picture in use, if one is. */
  current: string | null;
  onPick: (id: string) => void;
};

/** Every word typed must match a picture's title or its series. */
export function findPictures(query: string): readonly LibraryImage[] {
  const words = searchWords(query);
  if (!words.length) return LIBRARY;
  return LIBRARY.filter((image) => {
    const text = fold(`${image.title} ${image.series}`);
    return words.every((word) => text.includes(word));
  });
}

/** The series that have pictures, in order. */
const SERIES = LIBRARY_SERIES.filter((s) => LIBRARY.some((image) => image.series === s));

type TilesProps = { shown: readonly LibrarySeries[]; images: readonly LibraryImage[]; media: string; current: string | null; onPick: (id: string) => void };

/** The sheet's 513 tiles, by series: drawn again only when what they show changes, never for opening or closing. */
const SheetTiles = memo(function SheetTiles({ shown, images, media, current, onPick }: TilesProps) {
  return shown.map((s) => (
    <Fragment key={s}>
      <p className={fx.sheetGroup}>{s}</p>
      {images.filter((image) => image.series === s).map((image) => (
        <button key={image.id} type="button" className={fx.sheetTile} aria-pressed={current === image.id} onClick={() => onPick(image.id)}>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={libraryUrl(media, image.id, "tile")} alt="" crossOrigin="anonymous" loading="lazy" decoding="async" />
          <span>{image.title}</span>
        </button>
      ))}
    </Fragment>
  ));
});

/**
 * Every Inspora picture, by series: chips filter to one series, and the search looks through them all (a chip clears
 * it; clearing it brings the chip's series back). Choosing a picture puts it on and closes the sheet. Its tiles are
 * built once, in idle time after the editor opens (or when it first opens), so opening it only shows them.
 */
export function LibrarySheet({ open, onClose, media, current, onPick }: SheetProps) {
  const dialog = useRef<HTMLDialogElement>(null);
  const grid = useRef<HTMLDivElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const [series, setSeries] = useState<LibrarySeries | "All">("All");
  const [query, setQuery] = useState("");
  const [built, setBuilt] = useState(false);
  // the tiles keep one function, which calls the latest onPick
  const pickRef = useRef(onPick);
  useLayoutEffect(() => {
    pickRef.current = onPick;
  });
  const stablePick = useCallback((id: string) => pickRef.current(id), []);
  useEffect(() => {
    // a transition React can set aside for anything more urgent, so building the tiles never holds the page up
    const build = () => startTransition(() => setBuilt(true));
    if (typeof requestIdleCallback !== "function") {
      const t = setTimeout(build, 1500);
      return () => clearTimeout(t);
    }
    const id = requestIdleCallback(build, { timeout: 4000 });
    return () => cancelIdleCallback(id);
  }, []);
  if (open && !built) setBuilt(true);
  useEffect(() => {
    const node = dialog.current;
    if (!node) return;
    if (open && !node.open) {
      node.showModal();
      // the sheet itself takes the focus (no ring on Close), and opens on the picture in use
      node.focus();
      const box = grid.current;
      const at = box?.querySelector<HTMLElement>('[aria-pressed="true"]');
      if (box && at) {
        const g = box.getBoundingClientRect();
        const r = at.getBoundingClientRect();
        box.scrollTop += r.top + r.height / 2 - (g.top + g.height / 2);
      }
    } else if (!open && node.open) node.close();
  }, [open]);
  const searching = searchWords(query).length > 0;
  const found = useMemo(() => (searchWords(query).length ? findPictures(query) : null), [query]);
  // a search shows what it finds in every series, under their names
  const shown = useMemo(() => (found ? SERIES.filter((s) => found.some((image) => image.series === s)) : series === "All" ? SERIES : [series]), [found, series]);
  const find = (value: string) => {
    setQuery(value);
    grid.current?.scrollTo({ top: 0 });
  };
  return (
    <dialog
      ref={dialog}
      className={fx.sheet}
      tabIndex={-1}
      aria-labelledby="library-sheet-title"
      onClose={() => {
        // it opens again without the last search
        setQuery("");
        onClose();
      }}
      onClick={(event) => {
        // a click on the backdrop closes it
        const box = event.currentTarget.getBoundingClientRect();
        if (event.clientX < box.left || event.clientX > box.right || event.clientY < box.top || event.clientY > box.bottom) onClose();
      }}
      onKeyDown={(event) => {
        // "/" goes to the search, as it does in the sidebar
        if (event.key !== "/" || event.target instanceof HTMLInputElement) return;
        event.preventDefault();
        searchRef.current?.focus();
      }}
    >
      <div className={fx.sheetHead}>
        <div className={fx.sheetTitle}>
          <h2 id="library-sheet-title">Inspora pictures ({LIBRARY.length})</h2>
          <p>Choose one to work on.</p>
        </div>
        <div className={fx.sheetFind}>
          <SearchField value={query} onChange={find} inputRef={searchRef} placeholder="Search pictures" label="Search pictures" shortcut="/" />
        </div>
        <button type="button" className={styles.iconButton} aria-label="Close" onClick={onClose}>
          <X size={16} strokeWidth={1.75} aria-hidden="true" />
        </button>
      </div>
      <div className={`${fx.chips} ${fx.sheetChips}`} role="group" aria-label="Series">
        {(["All", ...SERIES] as const).map((s) => (
          <button
            key={s}
            type="button"
            aria-pressed={!searching && series === s}
            onClick={() => {
              setQuery("");
              setSeries(s);
              grid.current?.scrollTo({ top: 0 });
            }}
          >
            {s}
          </button>
        ))}
      </div>
      <div ref={grid} className={fx.sheetGrid}>
        {found && !found.length ? (
          <div className={`${styles.empty} ${fx.sheetEmpty}`}>
            <p>Nothing matches “{query.trim()}”.</p>
            <button type="button" className={styles.textButton} onClick={() => { find(""); searchRef.current?.focus(); }}>Clear search</button>
          </div>
        ) : null}
        {built ? <SheetTiles shown={shown} images={found ?? LIBRARY} media={media} current={current} onPick={stablePick} /> : null}
      </div>
      <p className={styles.srOnly} aria-live="polite">{found ? `${found.length} ${found.length === 1 ? "picture" : "pictures"} found` : ""}</p>
    </dialog>
  );
}
