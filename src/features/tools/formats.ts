import { BACKGROUNDS_FORMAT } from "./backgrounds/format";
import type { DesignFormat, DesignFormats } from "./designs/format";
import type { ToolSlug } from "./list";

// The one place each tool's design format is named, as list.ts names the tools: a tool's saved designs and short
// links are its format (in its own folder) and a line here, never a change to the shared code that uses them. A
// tool without one stores nothing yet: Image Effects, until its codes are settled.

const FORMATS: Partial<Record<ToolSlug, DesignFormat>> = {
  backgrounds: BACKGROUNDS_FORMAT,
};

export const designFormat: DesignFormats = (tool) => FORMATS[tool] ?? null;
