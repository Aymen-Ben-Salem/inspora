"use server";

import { toolsLimits } from "../access";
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

// The editor's saved designs, for the signed-in account only: access.ts decides who may save and how much, the
// session says who is asking, and nothing the browser sends names an account.

async function asAccount<T>(work: (account: DesignsAccount) => Promise<DesignsResult<T>>): Promise<DesignsResult<T>> {
  const viewer = await sessionViewer();
  const limits = toolsLimits(viewer);
  if (!viewer.userId || !limits) return { ok: false, reason: "signed-out" };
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
  return asAccount((account) => saveDesign(toolsData, account, input, designFormat));
}

export async function renameMyDesign(input: unknown): Promise<DesignsResult<{ design: SavedDesign }>> {
  return asAccount((account) => renameSavedDesign(toolsData, account, input, designFormat));
}

export async function deleteMyDesign(input: unknown): Promise<DesignsResult<{ removed: boolean }>> {
  return asAccount((account) => deleteSavedDesign(toolsData, account, input));
}
