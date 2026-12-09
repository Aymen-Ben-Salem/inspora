import { describe, expect, it } from "vitest";
import type { Credit } from "../credits";
import { creditComment } from "../../export/metadata";
import { fileCredits } from "./metadata";

const raul: Credit = { kind: "After", post: "shader-dial", title: "Shader Dial", creator: { name: "Raul", username: "raul_dronca" }, href: "/posts/shader-dial" };
const shapeOnly: Credit = { kind: "Shape after", post: "gone-post", title: "Moving mountains", creator: { name: "Nic", username: "nicforey" }, href: null };

describe("file credits", () => {
  it("name the tool with the design's link, the credits and the lead work's page", () => {
    const file = fileCredits([raul], { look: "silk" }, "AbC");
    expect(file.software).toBe("Inspora Moving Backgrounds, https://www.inspora.design/tools/backgrounds#AbC");
    expect(file.author).toBe("After Shader Dial by @raul_dronca");
    expect(file.source).toBe("https://www.inspora.design/posts/shader-dial");
    expect(creditComment(file)).toBe(`${file.software} · ${file.author} · ${file.source}`);
  });

  it("carry only the tool for a design of Inspora's own, and no page for a work that isn't public", () => {
    expect(fileCredits([], { look: "folio" }, "x")).toEqual({ software: expect.any(String), author: null, source: null });
    const shape = fileCredits([shapeOnly], { look: "contours" }, "x");
    expect(shape.author).toBe("Shape after Moving mountains by @nicforey");
    expect(shape.source).toBeNull();
  });
});
