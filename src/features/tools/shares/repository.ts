import { and, count, eq, gt, isNotNull, sql } from "drizzle-orm";
import { type ToolSettings, toolShares } from "@/db/schema";
import type { ToolsLimits } from "../access";
import type { ToolsDb } from "../db";
import type { ToolSlug } from "../list";

/** A short link as stored. A taken-down link keeps only its id, tool and dates (a tombstone). */
export type ShareRow = typeof toolShares.$inferSelect;

/** A live short link: what its page shows. */
export type LiveShare = { id: string; tool: ToolSlug; settings: ToolSettings; title: string; previewKey: string };

export function liveShare(row: ShareRow | null | undefined): LiveShare | null {
  if (!row || row.takenDownAt || !row.settings || !row.title || !row.previewKey) return null;
  return { id: row.id, tool: row.tool as ToolSlug, settings: row.settings, title: row.title, previewKey: row.previewKey };
}

export async function findShare(db: ToolsDb, id: string): Promise<ShareRow | null> {
  const [row] = await db.select().from(toolShares).where(eq(toolShares.id, id)).limit(1);
  return row ?? null;
}

/** New links the account made in the last hour and day, against its limits. */
export async function shareAllowance(db: ToolsDb, userId: string, limits: ToolsLimits["shareLinks"], now: Date) {
  const hourAgo = new Date(now.getTime() - 60 * 60 * 1000);
  const dayAgo = new Date(now.getTime() - 24 * 60 * 60 * 1000);
  const [made] = await db
    .select({
      day: count(),
      hour: sql<number>`count(*) filter (where ${toolShares.createdAt} > ${hourAgo})`.mapWith(Number),
    })
    .from(toolShares)
    .where(and(eq(toolShares.createdBy, userId), gt(toolShares.createdAt, dayAgo)));
  return made.hour < limits.perHour && made.day < limits.perDay;
}

export type RecordOutcome = { kind: "created" | "existing"; share: LiveShare } | { kind: "taken-down" | "limited" };

/**
 * Records a short link once. The same id already there is that link (or its tombstone), and is never overwritten; a
 * new one counts against the account's limits. One account's links are recorded one at a time, so two at once
 * can't both pass a limit.
 */
export async function recordShare(
  tx: ToolsDb,
  share: LiveShare & { createdBy: string },
  limits: ToolsLimits["shareLinks"],
  now: Date,
): Promise<RecordOutcome> {
  await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${`tool_shares:${share.createdBy}`}, 0))`);
  const known = await findShare(tx, share.id);
  if (known) {
    const live = liveShare(known);
    return live ? { kind: "existing", share: live } : { kind: "taken-down" };
  }
  if (!(await shareAllowance(tx, share.createdBy, limits, now))) return { kind: "limited" };
  const inserted = await tx
    .insert(toolShares)
    .values({ id: share.id, tool: share.tool, settings: share.settings, title: share.title, previewKey: share.previewKey, createdBy: share.createdBy, createdAt: now })
    .onConflictDoNothing({ target: toolShares.id })
    .returning();
  if (inserted.length) return { kind: "created", share: liveShare(inserted[0])! };
  // Someone else recorded the same link a moment ago.
  const live = liveShare(await findShare(tx, share.id));
  return live ? { kind: "existing", share: live } : { kind: "taken-down" };
}

/**
 * Takes a link down for good: its settings, title and preview go, the id stays as a tombstone so the same design
 * shared again can't bring it back. Gives the preview's storage key to delete, or null when there was nothing live.
 */
export async function takeDownShare(db: ToolsDb, id: string, now: Date): Promise<{ previewKey: string } | null> {
  const [before] = await db
    .select({ previewKey: toolShares.previewKey })
    .from(toolShares)
    .where(and(eq(toolShares.id, id), isNotNull(toolShares.previewKey)))
    .limit(1);
  if (!before?.previewKey) return null;
  const changed = await db
    .update(toolShares)
    .set({ settings: null, title: null, previewKey: null, takenDownAt: now })
    .where(and(eq(toolShares.id, id), isNotNull(toolShares.previewKey)))
    .returning({ id: toolShares.id });
  return changed.length ? { previewKey: before.previewKey } : null;
}

/** The live links an account made, for a takedown by account. */
export async function sharesBy(db: ToolsDb, userId: string): Promise<string[]> {
  const rows = await db
    .select({ id: toolShares.id })
    .from(toolShares)
    .where(and(eq(toolShares.createdBy, userId), isNotNull(toolShares.previewKey)));
  return rows.map((row) => row.id);
}

/**
 * When an account is deleted its links keep working (user, 2026-12-06), but no longer say who made them.
 * Gives how many links it had made.
 */
export async function forgetShareCreator(db: ToolsDb, userId: string): Promise<number> {
  const changed = await db.update(toolShares).set({ createdBy: null }).where(eq(toolShares.createdBy, userId)).returning({ id: toolShares.id });
  return changed.length;
}
