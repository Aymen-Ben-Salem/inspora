"use client";

import { type DragEvent, type ReactNode, type RefObject, useCallback, useEffect, useRef, useState } from "react";
import { Maximize, Minimize } from "lucide-react";
import { useBrowserValue } from "./browser-value";
import styles from "./tools.module.css";

// What every tool's stage has around its picture: a choice tried by hovering, the note crediting a work as it comes
// into the design, full screen, and the frame it all sits in, where a file can be dropped.

// ---- hover to try ----

/** A design being tried by hovering over a choice; clicking keeps it. `without`: the choice is in, and comes out. */
export type Trial<D> = { name: string; design: D; without?: boolean };

/** Hovering tries a choice after this long; once trying, the next one at once. Leaving ends the try after a beat. */
const TRY_AFTER_MS = 120;
const TRY_END_MS = 80;

/**
 * Hovering a choice tries it on the stage after a beat (so sweeping across tiles doesn't flicker); while trying, the
 * next one shows at once. `leaveTrial`: the pointer left a group of choices, so the try ends after a beat, unless it
 * comes onto another choice first.
 */
export function useTrial<D>() {
  const [trial, setTrial] = useState<Trial<D> | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const trying = useRef(false);
  const tryOn = useCallback((name: string, design: D, without?: boolean) => {
    clearTimeout(timer.current);
    timer.current = setTimeout(() => {
      trying.current = true;
      setTrial(without === undefined ? { name, design } : { name, design, without });
    }, trying.current ? 0 : TRY_AFTER_MS);
  }, []);
  const endTrial = useCallback(() => {
    clearTimeout(timer.current);
    trying.current = false;
    setTrial(null);
  }, []);
  const leaveTrial = useCallback(() => {
    clearTimeout(timer.current);
    timer.current = setTimeout(() => {
      trying.current = false;
      setTrial(null);
    }, TRY_END_MS);
  }, []);
  return { trial, tryOn, endTrial, leaveTrial };
}

/** What the stage is trying, over the picture: "Trying Aurora, click to keep it". */
export function TryingNote({ trial }: { trial: Trial<unknown> }) {
  return (
    <p className={styles.trying} aria-hidden="true">
      {trial.without ? <>Without <b>{trial.name}</b><span>Click to remove it</span></> : <>Trying <b>{trial.name}</b><span>Click to keep it</span></>}
    </p>
  );
}

// ---- the credit note ----

/**
 * When a creator's work comes into the design (by Remix, a preset, a palette, a shape or undo), the stage credits it
 * for a few seconds, then the note fades; the tiles and every export keep the credit. A credit that only changes kind
 * ("After" to "Started from") or drops away doesn't bring the note back. `line` is the credits as the note says them.
 */
export function useCreditNote(credits: readonly { post: string }[], line: string) {
  const [seen, setSeen] = useState({ line: "", posts: [] as string[] });
  const [note, setNote] = useState({ text: "", shown: false });
  if (line !== seen.line) {
    const arrived = credits.some((c) => !seen.posts.includes(c.post));
    setSeen({ line, posts: credits.map((c) => c.post) });
    setNote((now) => (arrived ? { text: line, shown: true } : !line ? { ...now, shown: false } : now.shown ? { ...now, text: line } : now));
  }
  useEffect(() => {
    if (!note.shown) return;
    // Long enough to read: three seconds and a little more for each letter, seven at most.
    const t = setTimeout(() => setNote((now) => ({ ...now, shown: false })), Math.min(7000, 3000 + note.text.length * 40));
    return () => clearTimeout(t);
  }, [note]);
  const hide = useCallback(() => setNote((now) => ({ ...now, shown: false })), []);
  return { ...note, hide };
}

/** The credit note on the stage; it keeps its words while it fades. Screen readers hear the credits elsewhere. */
export function StageCredit({ note }: { note: { text: string; shown: boolean } }) {
  return <p className={styles.stageCredit} data-show={note.shown || undefined} aria-hidden="true">{note.text}</p>;
}

// ---- full screen ----

// Safari on iPad still uses the prefixed names; iPhone has none for a page element, so the button hides.
type FullscreenDocument = Document & { webkitFullscreenEnabled?: boolean; webkitFullscreenElement?: Element | null; webkitExitFullscreen?: () => void };
type FullscreenTarget = HTMLElement & { webkitRequestFullscreen?: () => void };
const fullscreenNode = () => document.fullscreenElement ?? (document as FullscreenDocument).webkitFullscreenElement ?? null;
/** Whether this browser can show a page element full screen. */
export const canGoFullscreen = () => Boolean(document.fullscreenEnabled || (document as FullscreenDocument).webkitFullscreenEnabled);

/**
 * Full screen shows the stage alone; its controls fade when the mouse rests (`idle`) and come back when it moves
 * (`wake`, on the stage's pointer moves). `toggle` goes in and out; `unavailable` hears when the browser refused.
 * `can` is false where the stage can't go full screen, so its button hides.
 */
export function useFullscreen(stage: RefObject<HTMLElement | null>, unavailable: () => void) {
  const can = useBrowserValue(canGoFullscreen, false);
  const [on, setOn] = useState(false);
  const [idle, setIdle] = useState(false);
  const idleTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const wake = useCallback(() => {
    setIdle(false);
    clearTimeout(idleTimer.current);
    idleTimer.current = setTimeout(() => setIdle(true), 2400);
  }, []);
  useEffect(() => {
    const onChange = () => {
      const now = stage.current !== null && fullscreenNode() === stage.current;
      setOn(now);
      if (now) wake();
    };
    document.addEventListener("fullscreenchange", onChange);
    document.addEventListener("webkitfullscreenchange", onChange);
    return () => {
      document.removeEventListener("fullscreenchange", onChange);
      document.removeEventListener("webkitfullscreenchange", onChange);
      clearTimeout(idleTimer.current);
    };
  }, [stage, wake]);
  const toggle = useCallback(() => {
    const node = stage.current as FullscreenTarget | null;
    if (!node) return;
    if (fullscreenNode()) {
      if (document.exitFullscreen) void document.exitFullscreen();
      else (document as FullscreenDocument).webkitExitFullscreen?.();
    } else if (node.requestFullscreen) {
      node.requestFullscreen().catch(() => unavailable());
    } else {
      node.webkitRequestFullscreen?.();
    }
  }, [stage, unavailable]);
  return { can, on, idle: on && idle, wake, toggle };
}

/** Full screen's button: among the stage's corner buttons, or in the toolbar. Hidden where full screen can't be had. */
export function FullscreenButton({ screen, inToolbar = false }: { screen: { can: boolean; on: boolean; toggle: () => void }; inToolbar?: boolean }) {
  if (!screen.can) return null;
  const size = inToolbar ? 16 : 15;
  const label = screen.on ? "Exit full screen" : "Full screen";
  return (
    <button type="button" className={inToolbar ? styles.toolButton : undefined} data-icon aria-label={label} data-tip={`${label} · F`} data-tip-side={inToolbar ? "bottom-end" : "top-end"} onClick={screen.toggle}>
      <span className={styles.morph} data-on={!screen.on}>
        <Maximize size={size} strokeWidth={1.75} aria-hidden="true" />
        <Minimize size={size} strokeWidth={1.75} aria-hidden="true" />
      </span>
    </button>
  );
}

// ---- the stage's frame ----

const dragsFiles = (event: DragEvent) => event.dataTransfer.types.includes("Files");

/**
 * The frame the stage sits in: `stage` first, then what lies over it. In full screen a move of the pointer wakes its
 * controls. A file dragged over it (not in full screen) can be dropped there: `dropHint` shows while it's held over,
 * and `onFile` gets the file. `data-stage` makes the whole frame the stage, for a tool whose keys treat it so.
 */
export function StageFrame({ frameRef, screen, dropHint, onFile, stage, children, "data-stage": wholeStage = false }: {
  frameRef: RefObject<HTMLDivElement | null>;
  screen: { on: boolean; idle: boolean; wake: () => void };
  dropHint: string;
  onFile: (file: File) => void;
  stage: ReactNode;
  children?: ReactNode;
  "data-stage"?: boolean;
}) {
  const [dropping, setDropping] = useState(false);
  return (
    <div
      ref={frameRef}
      className={styles.stageWrap}
      data-stage={wholeStage || undefined}
      data-idle={screen.idle || undefined}
      onPointerMove={screen.on ? screen.wake : undefined}
      onDragOver={(event) => {
        if (!dragsFiles(event) || screen.on) return;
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
        if (file) onFile(file);
      }}
    >
      {stage}
      {dropping ? <p className={styles.dropHint} aria-hidden="true">{dropHint}</p> : null}
      {children}
    </div>
  );
}
