import type { Works } from "../credits/works";
import type { ToolSlug } from "../list";

// The seam each tool plugs into for saved designs and short links. The shared code (settings.ts, the designs and
// shares services, the proxy's lookup) knows a tool's designs only through its format; ../formats.ts names each
// tool's, so a tool joins without a change to any of them.

/** A design as a tool reads it from a code: what is stored, and what a short link to it says. */
export type StoredDesign = {
  /** The design's code as the tool writes it back: what is stored. */
  code: string;
  /** How many colours the design has: a saved design's colour locks must match them. */
  colours: number;
  /** The posts whose works the design can credit: only these are read from the catalog for a link's title. */
  credited: readonly string[];
  /**
   * A short link's title, written by the tool, never by a person: what the design is and whose work is in it
   * (works that aren't public aren't credited).
   */
  title: (works: Works) => string;
};

/** A tool's designs as they are stored and shared. */
export type DesignFormat = {
  /** The longest code the tool writes: anything longer is refused before it is read. */
  maxCodeLength: number;
  /** A code read as the tool reads a link, or null when it isn't one of the tool's designs. */
  read: (code: string) => StoredDesign | null;
};

/** Each tool's format, or null for a tool that stores nothing yet: its designs and short links are refused. */
export type DesignFormats = (tool: ToolSlug) => DesignFormat | null;
