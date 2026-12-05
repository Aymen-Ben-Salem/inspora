import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Post } from "@/domain/post";

vi.mock("server-only", () => ({}));
const getPostBySlug = vi.fn<(slug: string) => Promise<Post | null>>();
vi.mock("@/data/posts-repository", () => ({ getPostBySlug: (slug: string) => getPostBySlug(slug) }));

const { CREDITED_POSTS, loadWorks } = await import("./catalog");
const { ARCHIVE_PALETTES } = await import("../color/archive-palettes");
const { WORK_PRESETS } = await import("./works");

const CDN = "https://media.example.test";
function post(slug: string, media: Post["media"][number], creator: Partial<Post["creator"]> = {}): Post {
  return {
    id: `id-${slug}`,
    slug,
    title: `Title of ${slug}`,
    creator: { id: "c1", name: "Raul", username: "raul_dronca", avatarUrl: `${CDN}/avatars/raul.webp`, ...creator },
    description: "",
    category: "Motion",
    industries: [],
    colors: [],
    styles: [],
    sourceUrl: "",
    createdAt: "2026-01-01T00:00:00.000Z",
    publishedAt: "2026-01-01T00:00:00.000Z",
    isFeatured: false,
    media: [media],
  };
}
const video = (slug: string): Post["media"][number] => ({
  id: "m1",
  type: "video",
  url: `${CDN}/${slug}/full.mp4`,
  posterUrl: `${CDN}/${slug}/poster.webp`,
  videoPreview: { url: `${CDN}/${slug}/preview.mp4`, storageKey: "k", width: 960, height: 540, bytes: 1, format: "mp4" },
  alt: "",
  width: 1920,
  height: 1080,
  position: 0,
});
const image = (slug: string): Post["media"][number] => ({
  id: "m2",
  type: "image",
  url: `${CDN}/${slug}/original.png`,
  variants: [400, 800, 1600, 2400].map((width) => ({ url: `${CDN}/${slug}/${width}.webp`, storageKey: "k", width, height: width / 2, bytes: 1, format: "webp" as const })),
  alt: "A gradient card",
  width: 3200,
  height: 1600,
  position: 0,
});

beforeEach(() => getPostBySlug.mockReset());

describe("credited works from the catalog", () => {
  it("asks for every post the tool credits, once: the 34 work presets, 23 palettes and two looks' works", () => {
    for (const p of WORK_PRESETS) expect(CREDITED_POSTS).toContain(p.post);
    for (const p of ARCHIVE_PALETTES) expect(CREDITED_POSTS).toContain(p.post);
    expect(CREDITED_POSTS).toEqual(expect.arrayContaining(["moving-mountains", "voice-model"]));
    expect(new Set(CREDITED_POSTS).size).toBe(CREDITED_POSTS.length);
    expect(CREDITED_POSTS).toHaveLength(39);
  });

  it("takes title, creator, avatar, clip and poster from the catalog, using its own media URLs", async () => {
    getPostBySlug.mockImplementation(async (slug) =>
      slug === "shader-dial" ? post(slug, video(slug)) : post(slug, image(slug), { name: "Basit", username: undefined, handle: "@basit_designs" }),
    );
    const works = await loadWorks(["shader-dial", "ui-cards"]);
    expect(works["shader-dial"]).toEqual({
      post: "shader-dial",
      title: "Title of shader-dial",
      creator: { name: "Raul", username: "raul_dronca" },
      avatar: `${CDN}/avatars/raul.webp`,
      media: { type: "video", src: `${CDN}/shader-dial/preview.mp4`, poster: `${CDN}/shader-dial/poster.webp`, width: 960, height: 540, alt: "Title of shader-dial" },
    });
    expect(works["ui-cards"].creator).toEqual({ name: "Basit", username: "basit_designs" });
    expect(works["ui-cards"].media).toEqual({ type: "image", src: `${CDN}/ui-cards/1600.webp`, poster: `${CDN}/ui-cards/800.webp`, width: 1600, height: 800, alt: "A gradient card" });
    const urls = JSON.stringify(works).match(/https?:\/\/[^"]+/g)!;
    expect(urls.every((url) => url.startsWith(`${CDN}/`))).toBe(true);
  });

  it("leaves out a post that is missing, not public, or fails to load", async () => {
    getPostBySlug.mockImplementation(async (slug) => {
      if (slug === "broken") throw new Error("database down");
      return slug === "gone" ? null : post(slug, video(slug));
    });
    const works = await loadWorks(["shader-dial", "gone", "broken"]);
    expect(Object.keys(works)).toEqual(["shader-dial"]);
  });
});
