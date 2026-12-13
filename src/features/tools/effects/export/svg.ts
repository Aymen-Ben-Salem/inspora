// The SVG export: an effect that can be drawn as a vector (its table row's `files`) gives its marks as VectorArt,
// laid out in the exported picture's pixels, and svgOf writes them. The file is built from numbers and escaped text
// only (Image Effects ticket 15): no script, no link, nothing it loads from anywhere. The two things it holds beyond
// shapes are its own: ASCII's font, inside the file as data, and Mosaic's relief, a filter it names itself.

export type Rgb = readonly [number, number, number];

/** How a part's marks meet what is under them, where not laid over it. */
export type Blend = "multiply" | "screen";

/** Mosaic's relief: a soft shadow cast on the grout and a lit and a shaded rim on each tile, as its canvas draws them. */
export type Relief = {
  readonly shadow: { readonly dx: number; readonly dy: number; readonly blur: number; readonly alpha: number } | null;
  readonly rim: { readonly dx: number; readonly dy: number; readonly light: number; readonly dark: number };
};

/** A typed character, centred on (x, y), in its colour at its opacity. */
export type TypeMark = { readonly x: number; readonly y: number; readonly ch: string; readonly colour: Rgb; readonly alpha: number };

export type VectorPart =
  /** Round dots, three numbers each (x, y, r); with `colours`, three bytes a dot in place of the fill. */
  | { readonly kind: "circles"; readonly fill: Rgb; readonly blend?: Blend; readonly circles: ArrayLike<number>; readonly colours?: ArrayLike<number> }
  /**
   * Closed shapes, each its points x, y, x, y…; with `colours`, three bytes a shape in place of the fill. `seam`
   * strokes each shape a hairline in its own colour, so shapes that meet edge to edge show no seam between them.
   */
  | {
      readonly kind: "polygons";
      readonly fill: Rgb;
      readonly blend?: Blend;
      readonly polygons: readonly ArrayLike<number>[];
      readonly colours?: ArrayLike<number>;
      readonly seam?: boolean;
      readonly relief?: Relief;
    }
  /** Open lines, each its points x, y, x, y…, drawn with round caps and joins. */
  | { readonly kind: "strokes"; readonly stroke: Rgb; readonly width: number; readonly lines: readonly ArrayLike<number>[] }
  /**
   * Type, set in `font.name` (embedded when `font.woff2` is given), centred on each mark: across by its middle, and
   * down by `rise`, how far the alphabetic baseline sits below the mark (a canvas's "middle"), else by the em box's centre.
   * `outline` thickens each letter by an outline of its own colour, that many pixels across.
   */
  | {
      readonly kind: "type";
      readonly size: number;
      readonly font: { readonly name: string; readonly weight: number; readonly woff2?: Uint8Array };
      readonly rise?: number;
      readonly outline?: number;
      readonly marks: readonly TypeMark[];
    };

/** A vector drawing, in pixels of a `width` × `height` picture, on its paper. */
export type VectorArt = { readonly width: number; readonly height: number; readonly paper: Rgb; readonly parts: readonly VectorPart[] };

/** What the file says about itself: its title and a line of credits. */
export type SvgAbout = { readonly title?: string; readonly description?: string };

/** A number to two places, written short; anything not a number is written 0. */
export function n2(v: number): string {
  if (!Number.isFinite(v)) return "0";
  const r = Math.round(v * 100) / 100;
  return String(Object.is(r, -0) ? 0 : r);
}

const byte = (v: number) => Math.max(0, Math.min(255, Math.round(Number.isFinite(v) ? v : 0)));

/** A colour as #rrggbb. */
export function hex(c: ArrayLike<number>, at = 0): string {
  return "#" + [c[at], c[at + 1], c[at + 2]].map((v) => byte(v).toString(16).padStart(2, "0")).join("");
}

const ESCAPES: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };

/**
 * Text made safe for XML, in an element or an attribute: the five markup characters escaped, and what XML 1.0 can't
 * hold (control characters, lone surrogates, U+FFFE and U+FFFF) left out.
 */
export function escapeXml(text: string): string {
  return String(text)
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f￾￿]|[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/g, "")
    .replace(/[&<>"']/g, (c) => ESCAPES[c]);
}

/** Bytes as base64, in runs, so a large file never makes one huge argument list. */
export function base64(bytes: Uint8Array): string {
  let s = "";
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

/** A font name the file can carry as is: letters, digits and spaces. */
const fontName = (name: string) => name.replace(/[^A-Za-z0-9 ]/g, "").trim() || "Effects Type";

function pointsPath(points: ArrayLike<number>, close: boolean): string {
  let d = "";
  for (let i = 0; i + 1 < points.length; i += 2) d += (i ? "L" : "M") + n2(points[i]) + " " + n2(points[i + 1]);
  return d && close ? d + "Z" : d;
}

const blendStyle = (blend?: Blend) => (blend === "multiply" || blend === "screen" ? ` style="mix-blend-mode:${blend}"` : "");

/** Groups shapes by colour: one path a colour is smaller than one element a shape. */
function byColour(count: number, fill: Rgb, colours?: ArrayLike<number>): Map<string, number[]> {
  const groups = new Map<string, number[]>();
  for (let i = 0; i < count; i++) {
    const c = colours ? hex(colours, i * 3) : hex(fill);
    let group = groups.get(c);
    if (!group) groups.set(c, (group = []));
    group.push(i);
  }
  return groups;
}

function reliefFilter(r: Relief): string {
  const rim = (k: string, dx: number, dy: number, colour: string, alpha: number) =>
    `<feOffset in="SourceAlpha" dx="${n2(dx)}" dy="${n2(dy)}" result="${k}d"/><feComposite in="SourceAlpha" in2="${k}d" operator="out" result="${k}a"/>` +
    `<feFlood flood-color="${colour}" flood-opacity="${n2(alpha)}"/><feComposite in2="${k}a" operator="in" result="${k}"/>`;
  const shadow = r.shadow
    ? `<feGaussianBlur in="SourceAlpha" stdDeviation="${n2(r.shadow.blur)}"/><feOffset dx="${n2(r.shadow.dx)}" dy="${n2(r.shadow.dy)}"/>` +
      `<feComponentTransfer result="sh"><feFuncA type="linear" slope="${n2(r.shadow.alpha)}"/></feComponentTransfer>`
    : "";
  return (
    `<filter id="relief" x="0" y="0" width="100%" height="100%" color-interpolation-filters="sRGB">${shadow}` +
    rim("hi", r.rim.dx, r.rim.dy, "#ffffff", r.rim.light) +
    rim("lo", -r.rim.dx, -r.rim.dy, "#000000", r.rim.dark) +
    `<feMerge>${r.shadow ? '<feMergeNode in="sh"/>' : ""}<feMergeNode in="SourceGraphic"/><feMergeNode in="hi"/><feMergeNode in="lo"/></feMerge></filter>`
  );
}

function partSvg(part: VectorPart, out: string[]) {
  if (part.kind === "circles") {
    const { circles, colours } = part, count = Math.floor(circles.length / 3);
    out.push(`<g fill="${hex(part.fill)}"${blendStyle(part.blend)}>`);
    for (let i = 0; i < count; i++) {
      const fill = colours ? ` fill="${hex(colours, i * 3)}"` : "";
      out.push(`<circle cx="${n2(circles[i * 3])}" cy="${n2(circles[i * 3 + 1])}" r="${n2(circles[i * 3 + 2])}"${fill}/>`);
    }
    out.push("</g>");
  } else if (part.kind === "polygons") {
    const relief = part.relief ? reliefFilter(part.relief) : "";
    out.push(`${relief}<g${relief ? ' filter="url(#relief)"' : ""}${blendStyle(part.blend)}>`);
    for (const [colour, shapes] of byColour(part.polygons.length, part.fill, part.colours)) {
      const d = shapes.map((i) => pointsPath(part.polygons[i], true)).join("");
      if (!d) continue;
      const seam = part.seam ? ` stroke="${colour}" stroke-width="0.75" stroke-linejoin="round"` : "";
      out.push(`<path fill="${colour}"${seam} d="${d}"/>`);
    }
    out.push("</g>");
  } else if (part.kind === "strokes") {
    const d = part.lines.map((line) => pointsPath(line, false)).join("");
    if (d) out.push(`<path fill="none" stroke="${hex(part.stroke)}" stroke-width="${n2(part.width)}" stroke-linecap="round" stroke-linejoin="round" d="${d}"/>`);
  } else {
    const name = fontName(part.font.name), weight = Math.max(100, Math.min(900, Math.round(part.font.weight / 100) * 100) || 400);
    if (part.font.woff2) out.push(`<style>@font-face{font-family:'${name}';font-weight:${weight};src:url(data:font/woff2;base64,${base64(part.font.woff2)}) format('woff2')}</style>`);
    const rise = part.rise !== undefined && Number.isFinite(part.rise) ? part.rise : null, outline = part.outline && part.outline > 0 ? part.outline : 0;
    const thick = outline ? ` stroke-width="${n2(outline)}" stroke-linejoin="round"` : "";
    out.push(`<g font-family="'${name}', ui-monospace, monospace" font-weight="${weight}" font-size="${n2(part.size)}" text-anchor="middle"${rise === null ? ' dominant-baseline="central"' : ""}${thick}>`);
    for (const m of part.marks) {
      const ch = escapeXml(m.ch);
      if (!ch.trim()) continue;
      const alpha = m.alpha < 1 ? ` fill-opacity="${n2(Math.max(0, m.alpha))}"` : "";
      const colour = hex(m.colour), stroke = outline ? ` stroke="${colour}"${m.alpha < 1 ? ` stroke-opacity="${n2(Math.max(0, m.alpha))}"` : ""}` : "";
      out.push(`<text x="${n2(m.x)}" y="${n2(m.y + (rise ?? 0))}" fill="${colour}"${alpha}${stroke}>${ch}</text>`);
    }
    out.push("</g>");
  }
}

/** The drawing as an SVG file's text. */
export function svgOf(art: VectorArt, about: SvgAbout = {}): string {
  const w = n2(art.width), h = n2(art.height);
  const out = [`<?xml version="1.0" encoding="UTF-8"?>`, `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">`];
  if (about.title) out.push(`<title>${escapeXml(about.title)}</title>`);
  if (about.description) out.push(`<desc>${escapeXml(about.description)}</desc>`);
  out.push(`<rect width="${w}" height="${h}" fill="${hex(art.paper)}"/>`);
  for (const part of art.parts) partSvg(part, out);
  out.push("</svg>", "");
  return out.join("\n");
}

/** A turned square's corners, for a square dot of half-side r at (x, y) on a screen turned by `angle` radians. */
export function turnedSquare(x: number, y: number, r: number, angle: number): number[] {
  const ux = r * Math.cos(angle), uy = r * Math.sin(angle), vx = -uy, vy = ux;
  return [x - ux - vx, y - uy - vy, x + ux - vx, y + uy - vy, x + ux + vx, y + uy + vy, x - ux + vx, y - uy + vy];
}
