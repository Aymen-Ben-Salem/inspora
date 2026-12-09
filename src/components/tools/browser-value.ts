"use client";

import { useSyncExternalStore } from "react";

const unchanging = () => () => {};

/**
 * Something only the browser can tell (what it supports, the keyboard, the app it runs in) that stays the same while
 * the page is open: `onServer` while the server renders and the page hydrates, then the browser's answer.
 */
export const useBrowserValue = <T>(read: () => T, onServer: T): T => useSyncExternalStore(unchanging, read, () => onServer);
