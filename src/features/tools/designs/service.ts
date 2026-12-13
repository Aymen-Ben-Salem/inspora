import type { ToolsLimits } from "../access";
import type { ToolsData } from "../db";
import { isToolSlug } from "../list";
import type { DesignFormat, DesignFormats } from "./format";
import { cleanDesignName } from "./names";
import { type SavedDesignRow, deleteDesign, insertDesign, listDesigns, renameDesign } from "./repository";
import { designSettings, readSettings } from "./settings";

// Saved designs: what the account keeps for each tool, read and written only through here. Everything arriving is
// checked as if hostile: the tool, the name, the design (with the tool's own reader, its format) and the ids. A
// tool without a format keeps nothing. `formats` finds each tool's (the tools' registry, ../formats.ts, from the
// server actions; a test's own in tests).

/** A saved design as the editor gets it: its link code and colour locks, never anything else of the account's. */
export type SavedDesign = { id: string; name: string; code: string; locks: boolean[] | null; savedAt: string };

/** A signed-in account allowed to save, with its limits (access.ts decides both). */
export type DesignsAccount = { userId: string; limits: ToolsLimits };

export type DesignsFailure = "signed-out" | "invalid" | "full" | "missing" | "unavailable";
export type DesignsResult<T> = ({ ok: true } & T) | { ok: false; reason: DesignsFailure };

/** More than any cap: a list never grows past this, even if a cap is lowered after designs were kept. */
const MOST_LISTED = 2000;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

function toSaved(format: DesignFormat, row: SavedDesignRow): SavedDesign | null {
  const settings = readSettings(format, row.settings);
  return settings && { id: row.id, name: row.name, code: settings.code, locks: settings.locks, savedAt: row.createdAt.toISOString() };
}

const fields = (input: unknown) => (input && typeof input === "object" && !Array.isArray(input) ? (input as Record<string, unknown>) : {});

/** The account's saved designs for a tool, newest first. */
export async function savedDesigns(data: ToolsData, account: DesignsAccount, tool: unknown, formats: DesignFormats): Promise<DesignsResult<{ designs: SavedDesign[] }>> {
  if (!isToolSlug(tool)) return { ok: false, reason: "invalid" };
  const format = formats(tool);
  if (!format) return { ok: true, designs: [] };
  const rows = await data.read((db) => listDesigns(db, account.userId, tool, MOST_LISTED));
  return { ok: true, designs: rows.flatMap((row) => toSaved(format, row) ?? []) };
}

/**
 * Saves a design: `{ tool, name, code, locks?, savedAt? }`. `savedAt`, from Undo, puts a removed design back where it
 * was (never later than now). Saving a design already kept gives back the kept one.
 */
export async function saveDesign(data: ToolsData, account: DesignsAccount, input: unknown, formats: DesignFormats): Promise<DesignsResult<{ design: SavedDesign; existing: boolean }>> {
  const { tool, name, code, locks, savedAt } = fields(input);
  const format = isToolSlug(tool) && formats(tool);
  if (!format) return { ok: false, reason: "invalid" };
  const clean = cleanDesignName(name);
  const settings = designSettings(format, code, locks)?.settings;
  const now = data.now?.() ?? new Date();
  let createdAt: Date | undefined;
  if (savedAt !== undefined && savedAt !== null) {
    createdAt = typeof savedAt === "string" && savedAt.length <= 40 ? new Date(savedAt) : new Date(Number.NaN);
    if (Number.isNaN(createdAt.getTime()) || createdAt.getTime() > now.getTime()) return { ok: false, reason: "invalid" };
  }
  if (!clean || !settings) return { ok: false, reason: "invalid" };
  // a kept row that no longer reads is never listed, so it can't be deleted: it doesn't count toward the cap
  const outcome = await data.write((tx) =>
    insertDesign(tx, { userId: account.userId, tool, name: clean, settings, createdAt: createdAt ?? now }, account.limits.savedDesigns, (kept) => readSettings(format, kept) !== null),
  );
  if (outcome.kind === "full") return { ok: false, reason: "full" };
  const design = toSaved(format, outcome.design);
  return design ? { ok: true, design, existing: outcome.kind === "existing" } : { ok: false, reason: "unavailable" };
}

/** Renames one of the account's designs: `{ tool, id, name }`. */
export async function renameSavedDesign(data: ToolsData, account: DesignsAccount, input: unknown, formats: DesignFormats): Promise<DesignsResult<{ design: SavedDesign }>> {
  const { tool, id, name } = fields(input);
  if (!isToolSlug(tool)) return { ok: false, reason: "invalid" };
  const clean = cleanDesignName(name);
  if (!clean) return { ok: false, reason: "invalid" };
  const format = formats(tool);
  if (!format || typeof id !== "string" || !UUID.test(id)) return { ok: false, reason: "missing" };
  const now = data.now?.() ?? new Date();
  const row = await data.read((db) => renameDesign(db, { userId: account.userId, tool, id, name: clean, now }));
  const design = row && toSaved(format, row);
  return design ? { ok: true, design } : { ok: false, reason: "missing" };
}

/** Removes one of the account's designs for good: `{ tool, id }`. Removing one already gone is fine. */
export async function deleteSavedDesign(data: ToolsData, account: DesignsAccount, input: unknown): Promise<DesignsResult<{ removed: boolean }>> {
  const { tool, id } = fields(input);
  if (!isToolSlug(tool)) return { ok: false, reason: "invalid" };
  if (typeof id !== "string" || !UUID.test(id)) return { ok: true, removed: false };
  return { ok: true, removed: await data.read((db) => deleteDesign(db, { userId: account.userId, tool, id })) };
}
