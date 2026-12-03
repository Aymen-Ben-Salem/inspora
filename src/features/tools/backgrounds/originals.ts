import "server-only";

import { getPostBySlug } from "@/data/posts-repository";
import { WORK_PRESETS } from "./mockup-data";

/** The catalog media of the work a preset was made after: what "View original" plays. */
export type Original = {
  type: "video" | "image";
  src: string;
  poster?: string;
  width: number;
  height: number;
  alt: string;
  creator: string;
};

// Mockup (ticket 01): read each preset's post by slug; a post that is gone or unpublished simply has no
// original. Ticket 05 re-matches all 34 presets and stores the crop.
export async function loadOriginals(): Promise<Record<string, Original>> {
  const entries = await Promise.all(
    WORK_PRESETS.map(async (preset): Promise<[string, Original] | null> => {
      const post = await getPostBySlug(preset.slug).catch(() => null);
      const media = post?.media[0];
      if (!post || !media) return null;
      const image = media.variants?.filter((v) => v.width <= 1600).at(-1)?.url ?? media.url;
      return [
        preset.slug,
        {
          type: media.type,
          src: media.type === "video" ? (media.videoPreview?.url ?? media.url) : image,
          poster: media.posterUrl,
          width: media.width,
          height: media.height,
          alt: media.alt || post.title,
          creator: post.creator.name,
        },
      ];
    }),
  );
  return Object.fromEntries(entries.filter((entry) => entry !== null));
}
