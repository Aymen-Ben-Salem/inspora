import { sql } from "drizzle-orm";
import type { ToolsDb } from "./db";
import { deleteAccountDesigns } from "./designs/repository";
import { forgetShareCreator } from "./shares/repository";

/**
 * What the tools keep for an account, when the account is deleted (inside its deletion's transaction): its saved
 * designs go for good; its short links keep working but no longer say who made them (user, 2026-12-06). The tools'
 * tables exist only where their migration ran (Preview until the tools launch); elsewhere there's nothing to do.
 */
export async function forgetToolsAccount(tx: ToolsDb, userId: string): Promise<{ designs: number; shares: number }> {
  const found = await tx.execute(sql`select to_regclass('public.tool_designs') is not null and to_regclass('public.tool_shares') is not null as present`);
  const [row] = (found as unknown as { rows: { present: boolean }[] }).rows;
  if (!row?.present) return { designs: 0, shares: 0 };
  return { designs: await deleteAccountDesigns(tx, userId), shares: await forgetShareCreator(tx, userId) };
}
