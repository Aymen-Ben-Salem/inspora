/** Each tool's pages live at /tools/<slug>. Mockups and Motion join when their turn comes. */
export type ToolSlug = "backgrounds" | "effects";

export type Tool = {
  slug: ToolSlug;
  name: string;
  summary: string;
  /**
   * The tool works fully. The launched site lists and serves finished tools only; Preview also lists the
   * unfinished ones, tagged "In progress", so the team can reach them (access.ts applies this).
   */
  finished: boolean;
};

/** Every tool, in the order /tools lists them. */
export const TOOLS: readonly Tool[] = [
  {
    slug: "backgrounds",
    name: "Moving Backgrounds",
    summary: "Looping backgrounds for heroes, cards and wallpapers. Export as image, video, code or a prompt.",
    finished: true, // the user approved it after the quality pass (ticket 10, 2026-12-07)
  },
  {
    slug: "effects",
    name: "Image Effects",
    summary: "Print, pixel, glass and material looks for your pictures. Stack them, mask them, add type, then export.",
    finished: false, // a clickable mockup on stand-in rendering (Image Effects ticket 01)
  },
];

/** Whether a value names one of the tools (anything from a request is checked with this). */
export const isToolSlug = (value: unknown): value is ToolSlug => TOOLS.some((tool) => tool.slug === value);

export function toolHref(tool: Pick<Tool, "slug">) {
  return `/tools/${tool.slug}`;
}
