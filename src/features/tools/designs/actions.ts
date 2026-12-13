"use server";

import { toolLimits, toolsLimits } from "../access";
import { designFormat } from "../formats";
import { toolsData } from "../server-data";
import { sessionViewer } from "../viewer";
import {
  type DesignsAccount,
  type DesignsResult,
  type SavedDesign,
  deleteSavedDesign,
  renameSavedDesign,
  saveDesign,
  savedDesigns,
} from "./service";

// The editor's saved designs, for the signed-in account only: access.ts decides who may save, in which tools and how
// much, the session says who is asking, and nothing the browser sends names an account.

/** `saving`: the input names a tool to save in, which the viewer must be able to use. */
async function asAccount<T>(work: (account: DesignsAccount) => Promise<DesignsResult<T>>, saving?: { tool: unknown }): Promise<DesignsResult<T>> {
  const viewer = await sessionViewer();
  let limits = toolsLimits(viewer);
  if (!viewer.userId || !limits) return { ok: false, reason: "signed-out" };
  if (saving) {
    limits = toolLimits(viewer, saving.tool);
    if (!limits) return { ok: false, reason: "invalid" };
  }
  try {
    return await work({ userId: viewer.userId, limits });
  } catch (error) {
    console.error("Saved designs are unavailable.", error);
    return { ok: false, reason: "unavailable" };
  }
}

export async function listMyDesigns(tool: unknown): Promise<DesignsResult<{ designs: SavedDesign[] }>> {
  return asAccount((account) => savedDesigns(toolsData, account, tool, designFormat));
}

export async function saveMyDesign(input: unknown): Promise<DesignsResult<{ design: SavedDesign; existing: boolean }>> {
  const tool = input && typeof input === "object" && !Array.isArray(input) ? (input as { tool?: unknown }).tool : undefined;
  return asAccount((account) => saveDesign(toolsData, account, input, designFormat), { tool });
}

export async function renameMyDesign(input: unknown): Promise<DesignsResult<{ design: SavedDesign }>> {
  return asAccount((account) => renameSavedDesign(toolsData, account, input, designFormat));
}

export async function deleteMyDesign(input: unknown): Promise<DesignsResult<{ removed: boolean }>> {
  return asAccount((account) => deleteSavedDesign(toolsData, account, input));
}
