import { describe, expect, it } from "vitest";
import { base64, escapeXml, hex, n2, svgOf, turnedSquare, type VectorArt } from "./svg";

/** Checks that the text is well-formed XML as far as tags go: every element opened is closed, in order. */
function wellFormed(xml: string) {
  const body = xml.replace(/^<\?xml[^>]*\?>/, "").replace(/<style>[\s\S]*?<\/style>/g, "");
  const stack: string[] = [];
  for (const m of body.matchAll(/<(\/?)([A-Za-z][\w-]*)((?:\s+[\w:-]+="[^"<>]*")*)\s*(\/?)>/g)) {
    const [, close, name, , self] = m;
    if (self) continue;
    if (close) expect(stack.pop()).toBe(name);
    else stack.push(name);
  }
  expect(stack).toEqual([]);
  // nothing that looks like markup is left outside a tag
  expect(body.replace(/<(\/?)([A-Za-z][\w-]*)((?:\s+[\w:-]+="[^"<>]*")*)\s*(\/?)>/g, "")).not.toMatch(/[<>]/);
}

/** No script, no event handler, no link to anything outside the file. */
function selfContained(xml: string) {
  expect(xml).not.toMatch(/<script|<foreignObject|<image|<use|<a[\s>]|href|javascript:|on\w+=/i);
  const urls = [...xml.matchAll(/url\(([^)]*)\)/g)].map((m) => m[1]);
  for (const url of urls) expect(url).toMatch(/^(#relief|data:font\/woff2;base64,[A-Za-z0-9+/=]+)$/);
  const links = [...xml.matchAll(/https?:\/\/[^\s"'<>]*/g)].map((m) => m[0]);
  expect(links.every((l) => l === "http://www.w3.org/2000/svg")).toBe(true);
}

const art = (parts: VectorArt["parts"]): VectorArt => ({ width: 200, height: 100, paper: [250, 248, 240], parts });

describe("svgOf", () => {
  it("writes each kind of part as well-formed, self-contained SVG", () => {
    const svg = svgOf(
      art([
        { kind: "circles", fill: [10, 20, 30], blend: "multiply", circles: [10, 10, 2, 20.004, 30.456, 3.1], colours: [255, 0, 0, 0, 255, 0] },
        { kind: "polygons", fill: [0, 0, 0], polygons: [[0, 0, 10, 0, 10, 10], [20, 20, 30, 20, 30, 30]], colours: [1, 2, 3, 1, 2, 3], seam: true, relief: { shadow: { dx: 1, dy: 2, blur: 1, alpha: 0.3 }, rim: { dx: 1, dy: 1, light: 0.4, dark: 0.2 } } },
        { kind: "strokes", stroke: [5, 5, 5], width: 1.5, lines: [[0, 0, 5, 5, 10, 0]] },
        { kind: "type", size: 12, font: { name: "Effects Mono", weight: 500, woff2: new Uint8Array([1, 2, 3, 250]) }, marks: [{ x: 5, y: 6, ch: "@", colour: [0, 0, 0], alpha: 0.5 }] },
      ]),
      { title: "Halftone", description: "After a work by someone" },
    );
    wellFormed(svg);
    selfContained(svg);
    expect(svg).toContain('<svg xmlns="http://www.w3.org/2000/svg" width="200" height="100" viewBox="0 0 200 100">');
    expect(svg).toContain('<rect width="200" height="100" fill="#faf8f0"/>');
    expect(svg).toContain('<g fill="#0a141e" style="mix-blend-mode:multiply">');
    expect(svg).toContain('<circle cx="20" cy="30.46" r="3.1" fill="#00ff00"/>');
    // both triangles share a colour, so one path holds them
    expect(svg).toContain('<path fill="#010203" stroke="#010203" stroke-width="0.75" stroke-linejoin="round" d="M0 0L10 0L10 10ZM20 20L30 20L30 30Z"/>');
    expect(svg).toContain('filter="url(#relief)"');
    expect(svg).toContain('stroke-linecap="round" stroke-linejoin="round" d="M0 0L5 5L10 0"');
    expect(svg).toContain(`url(data:font/woff2;base64,${base64(new Uint8Array([1, 2, 3, 250]))})`);
    expect(svg).toContain('<text x="5" y="6" fill="#000000" fill-opacity="0.5">@</text>');
    expect(svg).toContain("<title>Halftone</title>");
  });

  it("escapes text, in marks and in what the file says about itself", () => {
    const svg = svgOf(
      art([{ kind: "type", size: 10, font: { name: "Mono'); } @import url(http://x.example/a.css); /*", weight: 500 }, marks: ["<", "&", '"', "'", ">", "\u0007"].map((ch, i) => ({ x: i, y: 0, ch, colour: [0, 0, 0], alpha: 1 })) }]),
      { title: '"><script>alert(1)</script>', description: "A & B <i>" },
    );
    wellFormed(svg);
    selfContained(svg);
    expect(svg).toContain(">&lt;</text>");
    expect(svg).toContain(">&amp;</text>");
    expect(svg).toContain(">&quot;</text>");
    expect(svg).toContain(">&#39;</text>");
    expect(svg).toContain(">&gt;</text>");
    expect(svg).not.toContain("\u0007");
    expect(svg).toContain("<title>&quot;&gt;&lt;script&gt;alert(1)&lt;/script&gt;</title>");
    expect(svg).toContain("<desc>A &amp; B &lt;i&gt;</desc>");
    // the font's name is reduced to letters, digits and spaces
    expect(svg).toContain(`font-family="'Mono  import urlhttpxexampleacss', ui-monospace, monospace"`);
  });

  it("writes numbers, never what isn't one", () => {
    const svg = svgOf(art([{ kind: "circles", fill: [0, 0, 0], circles: [Number.NaN, Infinity, -0.001] }]));
    expect(svg).toContain('<circle cx="0" cy="0" r="0"/>');
    expect(n2(1 / 3)).toBe("0.33");
    expect(n2(-0.004)).toBe("0");
    expect(hex([300, -5, 127.6])).toBe("#ff0080");
  });

  it("leaves out what XML can't hold", () => {
    expect(escapeXml("a\u0000b\ud800c\u{1F600}￾")).toBe("abc\u{1F600}");
  });

  it("turns a square dot with its screen", () => {
    const sq = turnedSquare(10, 10, 2, Math.PI / 4).map((v) => Math.round(v * 1000) / 1000);
    const d = Math.SQRT2 * 2;
    expect(sq).toEqual([10, Math.round((10 - d) * 1000) / 1000, Math.round((10 + d) * 1000) / 1000, 10, 10, Math.round((10 + d) * 1000) / 1000, Math.round((10 - d) * 1000) / 1000, 10]);
  });
});
