import { TOOLS, type Tool, type ToolSlug } from "./list";
import { isToolsPreviewEnabled } from "./preview";

/*
 * The one place that decides who can use the tools. The proxy, every tools route, server action and API ask
 * these functions, and nothing else decides access.
 *
 * Until the tools launch with the MCP they live on Preview only: anyone with the Preview link can use every
 * tool, finished or not, and saving designs or making short share links needs an Inspora sign-in.
 * Inspora Pro plugs in here at launch. Its rules for the tools aren't decided, so none are built.
 *
 * Pure, so client components can ask too, but only with the site their page passes down: the browser
 * doesn't see the server's environment.
 */

/** Where this deployment serves the tools: Preview, or (once they launch) the launched site. */
export type ToolsSite = "preview" | "launched";

/** Who is asking. Server actions read the signed-in user from the session. */
export type ToolsViewer = { userId: string | null };

/**
 * A visitor the request knows nothing about. Pages and the nav ask for `anyone`: they render the same for
 * everyone and don't read the session (Clerk runs only where an account is needed, such as server actions).
 */
export const anyone: ToolsViewer = { userId: null };

/** Null: this deployment serves no tools, so every /tools route 404s and the nav has no Tools entry. */
export function toolsSite(env: Record<string, string | undefined> = process.env): ToolsSite | null {
  // At launch the live site becomes "launched" here, together with the Pro rules below.
  return isToolsPreviewEnabled(env) ? "preview" : null;
}

/** Whether the viewer can use the tools at all. */
export function canUseTools(viewer: ToolsViewer, site: ToolsSite | null = toolsSite()): boolean {
  // Pro plugs in here for the launched site; on Preview anyone with the link can use the tools.
  return site !== null;
}

/** Whether the viewer can save designs and make short share links: both need an Inspora sign-in. */
export function canSaveTools(viewer: ToolsViewer, site: ToolsSite | null = toolsSite()): boolean {
  return canUseTools(viewer, site) && viewer.userId !== null;
}

/** How much one account may keep and make in the tools. */
export type ToolsLimits = {
  /** Designs saved in the account, for each tool. */
  savedDesigns: number;
  /** New short share links. A link to a design already shared is that same link, so it doesn't count again. */
  shareLinks: { perHour: number; perDay: number };
};

// Provisional (user, 2026-12-06): the real numbers are set with the Pro plan, here, once its costs are known.
// Until then these only bound abuse on Preview.
const PROVISIONAL_LIMITS: ToolsLimits = { savedDesigns: 500, shareLinks: { perHour: 30, perDay: 200 } };

/** The viewer's limits, or null when they can't save designs or make short links at all. */
export function toolsLimits(viewer: ToolsViewer, site: ToolsSite | null = toolsSite()): ToolsLimits | null {
  return canSaveTools(viewer, site) ? PROVISIONAL_LIMITS : null;
}

/**
 * The viewer's limits in one tool: null when they can't save designs or make short links, or can't use that tool
 * (on the launched site, a tool not finished yet). Saving and sharing ask this, so a tool's designs and links are made
 * only where the tool itself can be used.
 */
export function toolLimits(viewer: ToolsViewer, slug: unknown, site: ToolsSite | null = toolsSite(), tools: readonly Tool[] = TOOLS): ToolsLimits | null {
  return tools.some((tool) => tool.slug === slug) && canUseTool(viewer, slug as ToolSlug, site, tools) ? toolsLimits(viewer, site) : null;
}

/** The tools the viewer can open, in list order: every tool on Preview, finished ones on the launched site. */
export function toolsFor(viewer: ToolsViewer, site: ToolsSite | null = toolsSite(), tools: readonly Tool[] = TOOLS): Tool[] {
  if (!canUseTools(viewer, site)) return [];
  return tools.filter((tool) => site === "preview" || tool.finished);
}

/** Whether the viewer can open this tool's pages; when not, they 404. */
export function canUseTool(viewer: ToolsViewer, slug: ToolSlug, site: ToolsSite | null = toolsSite(), tools: readonly Tool[] = TOOLS): boolean {
  return toolsFor(viewer, site, tools).some((tool) => tool.slug === slug);
}

/**
 * Whether the viewer can open a tool's team pages under /tools/<slug>/dev (contact sheets and checks the team
 * compares builds with): Preview only, even after the tool launches.
 */
export function canUseToolDevPages(viewer: ToolsViewer, slug: ToolSlug, site: ToolsSite | null = toolsSite(), tools: readonly Tool[] = TOOLS): boolean {
  return site === "preview" && canUseTool(viewer, slug, site, tools);
}

/**
 * Whether a /tools URL is served; other URLs aren't the tools' to decide. The proxy asks this before anything
 * renders: under the site's root loading boundary a layout's notFound() still answers 200, with the page's
 * content and title in the response (checked with a production build), so the layouts are only a second line.
 */
export function canOpenToolsPath(viewer: ToolsViewer, pathname: string, site: ToolsSite | null = toolsSite(), tools: readonly Tool[] = TOOLS): boolean {
  const [start, section, slug, page] = pathname.split("/");
  if (start !== "" || section !== "tools") return true;
  if (!slug) return toolsFor(viewer, site, tools).length > 0; // never an empty /tools page
  const tool = tools.find((candidate) => candidate.slug === slug);
  // An unknown tool 404s anyway once the tools are on: no route matches it.
  if (!tool) return canUseTools(viewer, site);
  return page === "dev" ? canUseToolDevPages(viewer, tool.slug, site, tools) : canUseTool(viewer, tool.slug, site, tools);
}
