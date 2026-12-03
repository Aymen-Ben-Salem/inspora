import { expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/data/posts-repository", () => ({
  getPostBySlug: vi.fn(async (slug: string) => {
    if (slug === "shader-dial") {
      return {
        title: "Shader Dial",
        creator: { name: "Raul" },
        media: [{ type: "video", url: "/full.mp4", posterUrl: "/poster.webp", videoPreview: { url: "/preview.mp4" }, alt: "", width: 1200, height: 900 }],
      };
    }
    if (slug === "voice-model") {
      return {
        title: "voice model",
        creator: { name: "Bakers Studio" },
        media: [{ type: "image", url: "/original.png", variants: [{ url: "/800.webp", width: 800 }, { url: "/1600.webp", width: 1600 }, { url: "/2400.webp", width: 2400 }], alt: "Ribbon", width: 2400, height: 1800 }],
      };
    }
    if (slug === "7-8") throw new Error("database down");
    return null;
  }),
}));

const { loadOriginals } = await import("./originals");

it("uses the catalog's own media for each preset's work, and skips works that are gone or fail", async () => {
  const originals = await loadOriginals();
  expect(originals["shader-dial"]).toMatchObject({ type: "video", src: "/preview.mp4", poster: "/poster.webp", alt: "Shader Dial", creator: "Raul" });
  expect(originals["voice-model"]).toMatchObject({ type: "image", src: "/1600.webp", alt: "Ribbon" });
  expect(originals["7-8"]).toBeUndefined();
  expect(Object.keys(originals)).toHaveLength(2);
});
