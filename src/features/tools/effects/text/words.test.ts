import { describe, expect, it } from "vitest";
import { cleanWords, MAX_TEXT_LENGTH, MAX_TEXTS } from "../design";
import { LOOK_DEFAULTS } from "./look";
import { escapeMarkup, readTexts } from "./words";

// Text blocks are user content: what a person types, and what a link, a saved design or this browser's storage
// says they typed, is cleaned and bounded where it is read, and escaped wherever it reaches HTML or SVG.

describe("cleanWords", () => {
  it("keeps the words, their line breaks and any script, at most 200 characters", () => {
    expect(cleanWords("Hello\nworld")).toBe("Hello\nworld");
    expect(cleanWords("مرحبا · Привет · 你好")).toBe("مرحبا · Привет · 你好");
    expect([...cleanWords("é".repeat(300))]).toHaveLength(MAX_TEXT_LENGTH);
    expect([...cleanWords("😀".repeat(300))]).toHaveLength(MAX_TEXT_LENGTH);
  });

  it("turns other line endings and tabs into what the stage draws, and drops control and direction-override characters", () => {
    expect(cleanWords("a\r\nb\rc\td")).toBe("a\nb\nc d");
    expect(cleanWords("a\u0000b\u0007c\u001bd\u007fe\u0085f")).toBe("abcdef");
    // these reorder what is shown, so a title could read differently from what it holds
    expect(cleanWords("x‮gnp.exe‬y⁦z⁩")).toBe("xgnp.exeyz");
  });

  it("reads a huge string without working through all of it", () => {
    const huge = "a".repeat(5_000_000);
    const started = performance.now();
    expect(cleanWords(huge)).toHaveLength(MAX_TEXT_LENGTH);
    expect(performance.now() - started).toBeLessThan(50);
  });
});

describe("escapeMarkup", () => {
  it("escapes the five characters that change HTML and SVG, in text and in attributes", () => {
    expect(escapeMarkup(`<script>alert("x")</script> & 'y'`)).toBe("&lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt; &amp; &#39;y&#39;");
    expect(escapeMarkup("&amp;")).toBe("&amp;amp;");
    expect(escapeMarkup("Plain words")).toBe("Plain words");
  });
});

describe("readTexts", () => {
  const valid = { id: "t1", text: "Hi", font: "anton", weight: 400, size: 0.1, spacing: 0, line: 1.1, align: "left", rotate: 10, opacity: 0.5, colour: "#FF0000", x: 0.2, y: 0.3, width: 0.5, placement: "inside" };

  it("reads back a block as it was saved", () => {
    expect(readTexts([valid])).toEqual([{ ...valid, colour: "#ff0000", ...LOOK_DEFAULTS }]);
  });

  it("reads at most four blocks, and nothing from what isn't a list of them", () => {
    expect(readTexts(Array.from({ length: 9 }, (_, i) => ({ ...valid, id: `t${i}` })))).toHaveLength(MAX_TEXTS);
    expect(readTexts("nope")).toEqual([]);
    expect(readTexts({ length: 2, 0: valid })).toEqual([]);
    expect(readTexts([null, 3, "x", { text: 5 }])).toEqual([]);
  });

  it("bounds every field and puts anything unknown back to its default", () => {
    const [read] = readTexts([
      { id: "<b>", text: "x‮".repeat(300), font: "Comic Sans", weight: 9999, size: 40, spacing: -9, line: Infinity, align: "justify", rotate: 900, opacity: -1, colour: "red; background:url(x)", x: -5, y: Number.NaN, width: 0, placement: "behind" },
    ]);
    expect(read).toEqual({
      id: "t0",
      text: "x".repeat(MAX_TEXT_LENGTH),
      font: "grotesk",
      weight: 700,
      size: 0.6,
      spacing: -0.1,
      line: 1.1,
      align: "center",
      rotate: 180,
      opacity: 0,
      colour: "#ffffff",
      x: 0,
      y: 0.5,
      width: 0.08,
      placement: "over",
      ...LOOK_DEFAULTS,
    });
  });

  it("gives two blocks with the same id ids of their own", () => {
    const read = readTexts([valid, valid]);
    expect(new Set(read.map((t) => t.id)).size).toBe(2);
  });

  it("names a font only by an id in the table, never by anything an object inherits", () => {
    for (const font of ["__proto__", "constructor", "Anton", "https://evil.example/font.woff2"]) expect(readTexts([{ ...valid, font }])[0].font).toBe("grotesk");
  });
});
