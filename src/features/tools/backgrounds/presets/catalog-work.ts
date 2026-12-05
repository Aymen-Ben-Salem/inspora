// The works on Inspora the tool credits: the posts its work presets, archive palettes and two looks were made
// after. The catalog (server) resolves them; a work that isn't public is missing, and what is made after it hides.

/** A work's own media in the catalog, used as it is (never copied into the tool's storage). */
export type WorkMedia = {
  type: "video" | "image";
  /** A video's light preview clip (else the video), or the picture at most 1600 px wide. */
  src: string;
  /** A still: a video's poster, or the picture at most 800 px wide. */
  poster: string | null;
  width: number;
  height: number;
  alt: string;
};

export type Work = {
  post: string;
  title: string;
  /** `username` without the @. */
  creator: { name: string; username: string };
  avatar: string | null;
  media: WorkMedia | null;
};

/** The public works by post slug. */
export type Works = Readonly<Record<string, Work>>;

/** The work's page on Inspora. */
export const workHref = (post: string) => `/posts/${post}`;
