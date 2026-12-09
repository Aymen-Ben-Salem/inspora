"use client";

import { type RefObject, useEffect, useEffectEvent, useRef } from "react";

// What a tool keeps in this browser: conveniences only (the last tab, the draft, a setting of this device, short
// lists). Storage that is full or blocked keeps nothing, and reads as empty.

/** What this browser keeps under `key`; null when it keeps nothing there, or storage is blocked. */
export function readKept(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

/** Keeps `value` under `key`; full or blocked storage keeps nothing. */
export function keep(key: string, value: string) {
  try {
    localStorage.setItem(key, value);
  } catch {
    // full or blocked: nothing is kept
  }
}

export function forgetKept(key: string) {
  try {
    localStorage.removeItem(key);
  } catch {
    // blocked: nothing was kept
  }
}

/** A value this browser keeps that the page follows, for useSyncExternalStore. */
export type KeptValue<T> = { read: () => T; write: (value: T) => void; subscribe: (notify: () => void) => () => void };

/**
 * A value kept under `key`. `read` gives the same value until what's kept changes; `write` keeps a new one and tells
 * every reader on the page; with `acrossTabs`, a change made in another tab is heard too.
 */
export function keptValue<T>(key: string, { parse, format, acrossTabs = false }: { parse: (raw: string | null) => T; format: (value: T) => string; acrossTabs?: boolean }): KeptValue<T> {
  const listeners = new Set<() => void>();
  let kept: { raw: string | null; value: T } | null = null;
  return {
    read() {
      const raw = readKept(key);
      if (!kept || kept.raw !== raw) kept = { raw, value: parse(raw) };
      return kept.value;
    },
    write(value) {
      keep(key, format(value));
      listeners.forEach((notify) => notify());
    },
    subscribe(notify) {
      const onStorage = (event: StorageEvent) => event.key === key && notify();
      listeners.add(notify);
      if (acrossTabs) window.addEventListener("storage", onStorage);
      return () => {
        listeners.delete(notify);
        if (acrossTabs) window.removeEventListener("storage", onStorage);
      };
    },
  };
}

/**
 * Writes `value` a moment after it settles, and at once when the page goes (closed, reloaded, hidden or left), so the
 * last edit is never lost. Nothing is written until `opened` is true: the editor has read what was kept first.
 */
export function useWriteBehind<T>(value: T, write: (value: T) => void, opened: RefObject<boolean>) {
  const save = useEffectEvent(write);
  const unwritten = useRef<(() => void) | null>(null);
  useEffect(() => {
    if (!opened.current) return;
    unwritten.current = () => {
      unwritten.current = null;
      save(value);
    };
    const t = setTimeout(() => unwritten.current?.(), 300);
    return () => clearTimeout(t);
  }, [opened, value]);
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
}
