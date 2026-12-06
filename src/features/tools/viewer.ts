import "server-only";

import { auth } from "@clerk/nextjs/server";
import { isClerkConfigured } from "@/auth/config";
import { type ToolsViewer, anyone } from "./access";

/** Who is asking, from the session: for the tools' server actions (pages never read it). */
export async function sessionViewer(): Promise<ToolsViewer> {
  return isClerkConfigured() ? { userId: (await auth()).userId ?? null } : anyone;
}
