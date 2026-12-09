import type { ToolSettings } from "@/db/schema";
import type { DesignFormat, StoredDesign } from "./format";

// What a tool stores for a design, in an account (tool_designs) or behind a short link (tool_shares): its settings,
// never a picture or an uploaded photo. That is the design's code, read by the tool's format (format.ts) and stored
// as the tool writes it back, plus, for a saved design, the editor's colour locks.

export const SETTINGS_VERSION = 1;

function readCode(format: DesignFormat, code: unknown): StoredDesign | null {
  if (typeof code !== "string" || !code.length || code.length > format.maxCodeLength) return null;
  return format.read(code);
}

const isLocks = (value: unknown, colours: number): value is boolean[] =>
  Array.isArray(value) && value.length === colours && value.every((on) => typeof on === "boolean");

/**
 * The settings to store for a design, and the design as the tool reads it: its canonical code, and the colour locks
 * when given. Null when the code isn't one of the tool's designs, or the locks don't match its colours.
 */
export function designSettings(format: DesignFormat, code: unknown, locks?: unknown): { settings: ToolSettings; design: StoredDesign } | null {
  const design = readCode(format, code);
  if (!design) return null;
  if (locks === undefined || locks === null) return { settings: { v: SETTINGS_VERSION, code: design.code }, design };
  return isLocks(locks, design.colours) ? { settings: { v: SETTINGS_VERSION, code: design.code, locks: [...locks] }, design } : null;
}

/** Stored settings read back as strictly as they were written: nothing in them but a version, a code and locks. */
export function readSettings(format: DesignFormat, value: unknown): { code: string; locks: boolean[] | null } | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const { v, code, locks, ...rest } = value as Record<string, unknown>;
  if (v !== SETTINGS_VERSION || Object.keys(rest).length) return null;
  const design = readCode(format, code);
  if (!design) return null;
  if (locks === undefined) return { code: code as string, locks: null };
  return isLocks(locks, design.colours) ? { code: code as string, locks: [...locks] } : null;
}
