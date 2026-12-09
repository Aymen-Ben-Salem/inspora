"use client";

import { Fragment, useEffect, useRef, useState } from "react";
import { ImagePlus, X } from "lucide-react";
import { LIBRARY, LIBRARY_SERIES, type LibraryImage, type LibrarySeries, libraryUrl } from "@/features/tools/effects/library";
import { fold, searchWords } from "@/features/tools/search";
import { Group, Option, OptionGroup } from "../picker";
import styles from "../tools.module.css";
import { SearchField } from "../panel";
import type { EditorApi } from "./editor-api";
import type { OwnImage } from "./pictures";
import fx from "./effects.module.css";

/** Up to 12 of your images are kept (in the mockup, for this visit). */
export const MAX_OWN = 12;

type Props = {
  api: EditorApi;
  media: string;
  own: readonly OwnImage[];
  onPickFile: () => void;
  onUse: (ref: EditorApi["design"]["picture"]) => void;
  onRemoveOwn: (id: string) => void;
  onViewAll: () => void;
};

/**
 * The Image tab: Upload and your images in one grid, then every Inspora picture in one list, pictures only (their
 * names are in View all). View all opens them by series; on a computer it is pinned under the panel (ViewAllFoot),
 * on a phone it floats over the list's foot.
 */
export function ImagePanel({ api, media, own, onPickFile, onUse, onRemoveOwn, onViewAll }: Props) {
  const ref = api.design.picture;
  const inLibrary = ref.kind === "library" && LIBRARY.some((image) => image.id === ref.id);
  return (
    <>
      <Group title="Your images">
        <ul className={fx.ownGrid} aria-label="Your images">
          {own.length < MAX_OWN ? (
            <li>
              <button type="button" className={fx.addTile} aria-label="Upload an image: pick, drop or paste one" onClick={onPickFile}>
                <ImagePlus size={18} strokeWidth={1.75} aria-hidden="true" />
                <span>Upload</span>
              </button>
            </li>
          ) : null}
          {own.map((image) => (
            <li key={image.id}>
              <button type="button" className={fx.ownTile} aria-pressed={ref.kind === "own" && ref.id === image.id} aria-label={`Use ${image.name}`} onClick={() => onUse({ kind: "own", id: image.id })}>
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={image.tileUrl} alt="" />
              </button>
              <button type="button" className={`${styles.savedRemove} ${fx.ownRemove}`} aria-label={`Remove ${image.name}`} onClick={() => onRemoveOwn(image.id)}>
                <X size={12} strokeWidth={2.25} aria-hidden="true" />
              </button>
            </li>
          ))}
        </ul>
        <p className={styles.note}>Stays on this device.</p>
      </Group>
      <div className={fx.libraryList}>
        <OptionGroup label="Inspora pictures" columns="small" onPreviewEnd={api.leaveTrial}>
          {LIBRARY.map((image, i) => (
            <Option key={image.id} label={image.title} selected={ref.kind === "library" && ref.id === image.id} focusable={inLibrary ? ref.id === image.id : i === 0} onSelect={() => onUse({ kind: "library", id: image.id })}>
              {/* CORS, as the effect tiles load these same pictures to draw on: one download serves both */}
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img className={`${styles.tileThumb} ${fx.libraryThumb}`} src={libraryUrl(media, image.id, "tile")} alt="" crossOrigin="anonymous" loading="lazy" decoding="async" />
            </Option>
          ))}
        </OptionGroup>
        {api.phone ? (
          <button type="button" className={fx.viewAllPill} aria-haspopup="dialog" onClick={onViewAll}>View all</button>
        ) : null}
      </div>
    </>
  );
}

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

/**
 * Every Inspora picture, by series: chips filter to one series, and the search looks through them all (a chip clears
 * it; clearing it brings the chip's series back). Choosing a picture puts it on and closes the sheet.
 */
export function LibrarySheet({ open, onClose, media, current, onPick }: SheetProps) {
  const dialog = useRef<HTMLDialogElement>(null);
  const grid = useRef<HTMLDivElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const [series, setSeries] = useState<LibrarySeries | "All">("All");
  const [query, setQuery] = useState("");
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
  const found = searching ? findPictures(query) : null;
  const kept = LIBRARY_SERIES.filter((s) => LIBRARY.some((image) => image.series === s));
  // a search shows what it finds in every series, under their names
  const shown = found ? kept.filter((s) => found.some((image) => image.series === s)) : series === "All" ? kept : [series];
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
        {(["All", ...kept] as const).map((s) => (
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
        {shown.map((s) => (
          <Fragment key={s}>
            <p className={fx.sheetGroup}>{s}</p>
            {(found ?? LIBRARY).filter((image) => image.series === s).map((image) => (
              <button key={image.id} type="button" className={fx.sheetTile} aria-pressed={current === image.id} onClick={() => onPick(image.id)}>
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={libraryUrl(media, image.id, "tile")} alt="" crossOrigin="anonymous" loading="lazy" decoding="async" />
                <span>{image.title}</span>
              </button>
            ))}
          </Fragment>
        ))}
      </div>
      <p className={styles.srOnly} aria-live="polite">{found ? `${found.length} ${found.length === 1 ? "picture" : "pictures"} found` : ""}</p>
    </dialog>
  );
}
