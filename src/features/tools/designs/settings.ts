import type { ToolSettings } from "@/db/schema";
import { MAX_CODE_LENGTH, decodeDesign, encodeDesign } from "../backgrounds/code/link";
import type { ToolSlug } from "../list";

// What a tool stores for a design, in an account (tool_designs) or behind a short link (tool_shares): its settings,
// never a picture or an uploaded photo. For Moving Backgrounds that is the design's long-link code, read with the
// same decoder as a link (a version it knows, every field in bounds, the exact length), plus, for a saved design,
// the editor's colour locks. Codes are stored as the encoder writes them back, so a credit the design doesn't
// earn never reaches the database.

export const SETTINGS_VERSION = 1;

type Codec = (code: string) => { code: string; colours: number } | null;

/**
 * Each tool's reader for its codes: the canonical code and how many colours the design has. A tool without one
 * (Image Effects until its codes are settled) stores nothing: its designs and short links are refused.
 */
const CODECS: Partial<Record<ToolSlug, Codec>> = {
  backgrounds: (code) => {
    const design = decodeDesign(code);
    return design ? { code: encodeDesign(design), colours: design.colours.length } : null;
  },
};

/** Whether the tool has codes to store yet, and so saved designs and short links. */
export const storesDesigns = (tool: ToolSlug) => CODECS[tool] !== undefined;

function readCode(tool: ToolSlug, code: unknown) {
  const codec = CODECS[tool];
  if (!codec || typeof code !== "string" || !code.length || code.length > MAX_CODE_LENGTH) return null;
  return codec(code);
}

const isLocks = (value: unknown, colours: number): value is boolean[] =>
  Array.isArray(value) && value.length === colours && value.every((on) => typeof on === "boolean");

/**
 * The settings to store for a design: its canonical code, and the colour locks when given. Null when the code isn't
 * one of the tool's designs, or the locks don't match its colours.
 */
export function designSettings(tool: ToolSlug, code: unknown, locks?: unknown): ToolSettings | null {
  const read = readCode(tool, code);
  if (!read) return null;
  if (locks === undefined || locks === null) return { v: SETTINGS_VERSION, code: read.code };
  return isLocks(locks, read.colours) ? { v: SETTINGS_VERSION, code: read.code, locks: [...locks] } : null;
}

/** Stored settings read back as strictly as they were written: nothing in them but a version, a code and locks. */
export function readSettings(tool: ToolSlug, value: unknown): { code: string; locks: boolean[] | null } | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const { v, code, locks, ...rest } = value as Record<string, unknown>;
  if (v !== SETTINGS_VERSION || Object.keys(rest).length) return null;
  const read = readCode(tool, code);
  if (!read) return null;
  if (locks === undefined) return { code: code as string, locks: null };
  return isLocks(locks, read.colours) ? { code: code as string, locks: [...locks] } : null;
}
