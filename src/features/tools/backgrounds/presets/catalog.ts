import "server-only";

import { getPostBySlug } from "@/data/posts-repository";
import type { Post } from "@/domain/post";
import { ARCHIVE_PALETTES } from "../color/archive-palettes";
import { LOOKS } from "../looks";
import type { Work, WorkMedia, Works } from "./catalog-work";
import { WORK_PRESETS } from "./works";

/** Every post the tool credits: its work presets, its archive palettes and the works two looks are shaped after. */
export const CREDITED_POSTS: readonly string[] = [
  ...new Set([
    ...WORK_PRESETS.map((preset) => preset.post),
    ...ARCHIVE_PALETTES.map((palette) => palette.post),
    ...LOOKS.flatMap((look) => (look.shapeAfter ? [look.shapeAfter.post] : [])),
  ]),
];

function mediaOf(post: Post): WorkMedia | null {
  const media = post.media[0];
  if (!media) return null;
  const variant = (widest: number) => media.variants?.filter((v) => v.width <= widest).at(-1);
  if (media.type === "video") {
    const preview = media.videoPreview;
    return {
      type: "video",
      src: preview?.url ?? media.url,
      poster: media.posterUrl ?? null,
      width: preview?.width ?? media.width,
      height: preview?.height ?? media.height,
      alt: media.alt || post.title,
    };
  }
  const large = variant(1600);
  return {
    type: "image",
    src: large?.url ?? media.url,
    poster: variant(800)?.url ?? large?.url ?? media.url,
    width: large?.width ?? media.width,
    height: large?.height ?? media.height,
    alt: media.alt || post.title,
  };
}

function workOf(post: Post): Work {
  const { creator } = post;
  return {
    post: post.slug,
    title: post.title,
    creator: { name: creator.name, username: creator.username ?? creator.handle?.replace(/^@/, "") ?? creator.name },
    avatar: creator.avatarUrl || null,
    media: mediaOf(post),
  };
}

/**
 * The credited works that are public now, read from the catalog by slug (the site's own public read: published,
 * live, creator not removed). A post that is gone, unpublished or failing to load is left out, and the presets,
 * palettes and credits made after it hide. The media are the catalog's own URLs.
 */
export async function loadWorks(posts: readonly string[] = CREDITED_POSTS): Promise<Works> {
  const found = await Promise.all(
    posts.map(async (slug) => {
      const post = await getPostBySlug(slug).catch(() => null);
      return post ? workOf(post) : null;
    }),
  );
  return Object.fromEntries(found.filter((work) => work !== null).map((work) => [work.post, work]));
}
