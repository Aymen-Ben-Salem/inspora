import { type Work, workHref } from "./works";

// A credit names a creator whose work is in a design: what of it is there (in each tool's own words: "After",
// "Colours from"…), the work, and its page on Inspora. Each tool decides which credits a design earns; the
// credits themselves, and the line that carries them into files, links and prompts, are the same everywhere.

export type Credit<Kind extends string = string> = {
  kind: Kind;
  post: string;
  title: string;
  /** `username` without the @. */
  creator: { name: string; username: string };
  /** The work's page; null for a work credited by name only (one that isn't public any more). */
  href: string | null;
};

/** A credit to a public work. */
export function creditTo<Kind extends string>(kind: Kind, work: Work): Credit<Kind> {
  return { kind, post: work.post, title: work.title, creator: work.creator, href: workHref(work.post) };
}

/** The credits as one line: "After Shader Dial by @raul_dronca · Shape after Moving mountains by @nicforey". */
export function creditLine(credits: readonly Credit[]): string {
  return credits.map((c) => `${c.kind} ${c.title} by @${c.creator.username}`).join(" · ");
}
