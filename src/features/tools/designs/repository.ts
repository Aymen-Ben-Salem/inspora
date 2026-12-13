import { and, count, desc, eq, sql } from "drizzle-orm";
import { type ToolSettings, toolDesigns } from "@/db/schema";
import type { ToolsDb } from "../db";
import type { ToolSlug } from "../list";

/** A saved design as its owner sees it. */
export type SavedDesignRow = { id: string; name: string; settings: ToolSettings; createdAt: Date };

const columns = { id: toolDesigns.id, name: toolDesigns.name, settings: toolDesigns.settings, createdAt: toolDesigns.createdAt };
const order = [desc(toolDesigns.createdAt), desc(toolDesigns.id)];

/** The account's saved designs for a tool, newest first. */
export function listDesigns(db: ToolsDb, userId: string, tool: ToolSlug, limit: number): Promise<SavedDesignRow[]> {
  return db.select(columns).from(toolDesigns).where(and(eq(toolDesigns.userId, userId), eq(toolDesigns.tool, tool))).orderBy(...order).limit(limit);
}

export type SaveOutcome = { kind: "saved" | "existing"; design: SavedDesignRow } | { kind: "full" };

/**
 * Keeps a design in the account, unless the same design (the same link code) is already there, which it returns
 * instead, or the account already keeps `cap` designs for the tool. `createdAt` is now, or where a design was before,
 * for Undo. One account's saves run one at a time, so two at once can't both pass the cap.
 *
 * `readable` says whether stored settings still read as a design (the tool's format). Rows that don't are never
 * listed, so they can't be opened or deleted from the editor: they count neither as the design already kept nor
 * toward the cap. They are only counted, and read, once the account reaches the cap.
 */
export async function insertDesign(
  tx: ToolsDb,
  input: { userId: string; tool: ToolSlug; name: string; settings: ToolSettings; createdAt: Date },
  cap: number,
  readable: (settings: ToolSettings) => boolean = () => true,
): Promise<SaveOutcome> {
  await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${`tool_designs:${input.userId}:${input.tool}`}, 0))`);
  const mine = and(eq(toolDesigns.userId, input.userId), eq(toolDesigns.tool, input.tool));
  const sames = await tx.select(columns).from(toolDesigns).where(and(mine, sql`${toolDesigns.settings}->>'code' = ${input.settings.code}`)).orderBy(...order);
  const same = sames.find((row) => readable(row.settings));
  if (same) return { kind: "existing", design: same };
  const [{ kept }] = await tx.select({ kept: count() }).from(toolDesigns).where(mine);
  if (kept >= cap) {
    const all = await tx.select({ settings: toolDesigns.settings }).from(toolDesigns).where(mine);
    if (all.filter((row) => readable(row.settings)).length >= cap) return { kind: "full" };
  }
  const [design] = await tx
    .insert(toolDesigns)
    .values({ userId: input.userId, tool: input.tool, name: input.name, settings: input.settings, createdAt: input.createdAt, updatedAt: input.createdAt })
    .returning(columns);
  return { kind: "saved", design };
}

/** Renames one of the account's designs; null when it has none by that id. */
export async function renameDesign(db: ToolsDb, input: { userId: string; tool: ToolSlug; id: string; name: string; now: Date }) {
  const [design] = await db
    .update(toolDesigns)
    .set({ name: input.name, updatedAt: input.now })
    .where(and(eq(toolDesigns.id, input.id), eq(toolDesigns.userId, input.userId), eq(toolDesigns.tool, input.tool)))
    .returning(columns);
  return design ?? null;
}

/** Removes one of the account's designs for good; whether there was one. */
export async function deleteDesign(db: ToolsDb, input: { userId: string; tool: ToolSlug; id: string }) {
  const gone = await db
    .delete(toolDesigns)
    .where(and(eq(toolDesigns.id, input.id), eq(toolDesigns.userId, input.userId), eq(toolDesigns.tool, input.tool)))
    .returning({ id: toolDesigns.id });
  return gone.length > 0;
}

/** Everything an account keeps in the tools' designs, for when the account is deleted. */
export async function deleteAccountDesigns(db: ToolsDb, userId: string) {
  const gone = await db.delete(toolDesigns).where(eq(toolDesigns.userId, userId)).returning({ id: toolDesigns.id });
  return gone.length;
}
