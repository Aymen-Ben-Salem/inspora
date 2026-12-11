import { choice, type Effect, num } from "../engine/effect";
import { blur3 } from "../engine/grid";
import { monoFamily } from "../engine/helpers/fonts";
import { oklabOfBytes } from "../engine/helpers/oklab";
import { readGrid } from "../engine/helpers/read";
import { TONED_SHADERS, tonedPicture } from "../engine/helpers/toned";
import { ghash, mulberry32 } from "../engine/random";

// Tracker: boxes and labels that lock on to what stands out, as a camera's object detector draws them. Saliency on a
// grid 160 cells wide (light that differs from its surround, plus colour far from the frame's mean, in OKLab), its top
// share by Sensitivity joined into regions; the largest become boxes, overlaps merged. When a single subject leaves
// fewer regions than Boxes asks for, its parts get boxes too, as a detector boxes a face inside a person. Drawn over the
// picture: thin boxes, corner ticks, a label with a made-up id and confidence, and by Look a dashed path between the
// boxes and a readout, or a crosshair and the camera's caption. Ported from his `drawTracker` with its Nov 29 fix
// (effects.js at dd71277). The boxes are found on the CPU; the lines are laid on as marks and the type, in DM Mono,
// from one small canvas.

/** The saliency grid's width, cells. */
const GRID = 160;
/** The most labels a picture carries: a box's each, the caption, REC and the readout. */
const MOST_TEXTS = 16;

const COLOURS: Record<string, readonly [number, number, number]> = { green: [92, 242, 140], white: [255, 255, 255], orange: [255, 146, 51] };
const REC_RED: readonly [number, number, number] = [232, 57, 43];

export type Box = { x0: number; y0: number; x1: number; y1: number; area: number; sum: number };

/** The regions of a field at or above a threshold, joined across edges (not across rows' ends), in the order found. */
function regions(F: Float32Array, w: number, h: number, th: number, allowed: Uint8Array | null): Box[] {
  const n = w * h, lab = new Int32Array(n).fill(-1), out: Box[] = [];
  for (let k = 0; k < n; k++) {
    if (lab[k] >= 0 || F[k] < th || (allowed && !allowed[k])) continue;
    const stack = [k];
    lab[k] = out.length;
    const b = { x0: w, y0: h, x1: 0, y1: 0, area: 0, sum: 0 };
    while (stack.length) {
      const q = stack.pop()!, qx = q % w, qy = (q / w) | 0;
      b.area++;
      b.sum += F[q];
      b.x0 = Math.min(b.x0, qx);
      b.x1 = Math.max(b.x1, qx);
      b.y0 = Math.min(b.y0, qy);
      b.y1 = Math.max(b.y1, qy);
      for (const nb of [q - 1, q + 1, q - w, q + w])
        if (nb >= 0 && nb < n && lab[nb] < 0 && F[nb] >= th && (!allowed || allowed[nb]) && Math.abs((nb % w) - qx) <= 1) {
          lab[nb] = out.length;
          stack.push(nb);
        }
    }
    out.push(b);
  }
  return out;
}

const overlapRatio = (p: Box, q: Box) => {
  const ix = Math.max(0, Math.min(p.x1, q.x1) - Math.max(p.x0, q.x0) + 1), iy = Math.max(0, Math.min(p.y1, q.y1) - Math.max(p.y0, q.y0) + 1), i = ix * iy;
  return i / ((p.x1 - p.x0 + 1) * (p.y1 - p.y0 + 1) + (q.x1 - q.x0 + 1) * (q.y1 - q.y0 + 1) - i);
};

/** The boxes on a w × h grid of RGBA bytes, in grid cells, at most `most`. */
export function trackBoxes(grid: ArrayLike<number>, w: number, h: number, most: number, sens: number): Box[] {
  const n = w * h, L = new Float32Array(n), A = new Float32Array(n), B = new Float32Array(n);
  let ma = 0, mb = 0;
  for (let k = 0; k < n; k++) {
    const o = oklabOfBytes(grid[k * 4], grid[k * 4 + 1], grid[k * 4 + 2]);
    L[k] = o[0];
    A[k] = o[1];
    B[k] = o[2];
    ma += o[1];
    mb += o[2];
  }
  ma /= n;
  mb /= n;
  const b1 = blur3(L, w, h, 1), b2 = blur3(L, w, h, 8), sal = new Float32Array(n);
  for (let k = 0; k < n; k++) sal[k] = Math.abs(b1[k] - b2[k]) * 2 + Math.hypot(A[k] - ma, B[k] - mb);
  const Sm = blur3(sal, w, h, 2), th = Float32Array.from(Sm).sort()[Math.floor(n * (0.97 - 0.25 * sens))];
  const found = regions(Sm, w, h, th, null).sort((a, b) => b.area - a.area), keep: Box[] = [];
  for (const b of found) {
    if (b.area < n * 0.0015) break;
    const m = keep.find((k) => !(b.x0 > k.x1 + 2 || b.x1 < k.x0 - 2 || b.y0 > k.y1 + 2 || b.y1 < k.y0 - 2));
    if (m) {
      m.x0 = Math.min(m.x0, b.x0);
      m.y0 = Math.min(m.y0, b.y0);
      m.x1 = Math.max(m.x1, b.x1);
      m.y1 = Math.max(m.y1, b.y1);
    } else if (keep.length < most) keep.push({ ...b });
  }
  if (keep.length < most) {
    // one subject, more boxes asked for: its parts (an eye, a wing tip, a lace, a highlight)
    const f1 = blur3(L, w, h, 1), f2 = blur3(L, w, h, 3), Fs = new Float32Array(n), inMain = new Uint8Array(n);
    for (let k = 0; k < n; k++) Fs[k] = Math.abs(f1[k] - f2[k]) * 3 + Math.hypot(A[k] - ma, B[k] - mb) * 0.5;
    for (const b of keep) for (let y = b.y0; y <= b.y1; y++) for (let x = b.x0; x <= b.x1; x++) inMain[y * w + x] = 1;
    const Fm = blur3(Fs, w, h, 1), vals: number[] = [];
    for (let k = 0; k < n; k++) if (inMain[k] || !keep.length) vals.push(Fm[k]);
    vals.sort((p, q) => p - q);
    const t2 = vals[Math.floor(vals.length * (0.9 - 0.12 * sens))] || 0, parts = regions(Fm, w, h, t2, keep.length ? inMain : null).sort((p, q) => q.sum - p.sum);
    for (const p of parts) {
      if (keep.length >= most) break;
      const pw = p.x1 - p.x0 + 1, ph = p.y1 - p.y0 + 1;
      if (p.area < n * 0.0004 || pw * ph < 9) continue;
      // not a twin of a box, nor touching a box of its own size
      if (keep.some((k) => overlapRatio(k, p) > 0.35 || (!(p.x0 > k.x1 + 1 || p.x1 < k.x0 - 1 || p.y0 > k.y1 + 1 || p.y1 < k.y0 - 1) && (k.x1 - k.x0 + 1) * (k.y1 - k.y0 + 1) < 4 * pw * ph))) continue;
      keep.push({ ...p });
    }
  }
  return keep;
}

/** The camera's caption for a seed: its number, a date and a time. */
export function captionOf(seed: number): string {
  const h = (k: number) => ghash(seed, k, 5309), two = (v: number) => String(v).padStart(2, "0");
  return `CAM ${two(1 + Math.floor(h(1) * 16))}   2026-${two(1 + Math.floor(h(2) * 12))}-${two(1 + Math.floor(h(3) * 28))}  ${two(Math.floor(h(4) * 24))}:${two(Math.floor(h(5) * 60))}:${two(Math.floor(h(6) * 60))}`;
}

type Text = { text: string; x: number; y: number; colour: readonly number[] };
type Overlay = { lines: number[]; dashes: number[]; dots: number[]; texts: Text[]; fs: number };

/** What Tracker draws over the picture for its boxes, in the full render's pixels: marks (gpu.marks) and type. */
export function overlayOf(boxes: readonly Box[], cols: number, rows: number, W: number, H: number, look: string, colour: readonly [number, number, number], seed: number): Overlay {
  const sx = W / cols, sy = H / rows, u = Math.min(W, H) / 1000, fs = Math.max(9, 15 * u), lw = Math.max(1, 1.6 * u), tw = Math.max(1.5, 3 * u), random = mulberry32(seed * 113 + 7);
  const [r, g, b] = colour, lines: number[] = [], dashes: number[] = [], dots: number[] = [], texts: Text[] = [];
  const rect = (x0: number, y0: number, x1: number, y1: number, alpha: number, c: readonly number[] = colour) => lines.push((x0 + x1) / 2, (y0 + y1) / 2, Math.abs(x1 - x0), Math.abs(y1 - y0), 0, alpha, c[0], c[1], c[2]);
  const frames = boxes.map((bx) => [bx.x0 * sx - 6 * u, bx.y0 * sy - 6 * u, (bx.x1 - bx.x0 + 1) * sx + 12 * u, (bx.y1 - bx.y0 + 1) * sy + 12 * u]);
  if (look === "ai" && frames.length > 1) {
    // a dashed path through the boxes' centres, the dashes running on from one leg to the next
    let phase = 0;
    for (let i = 1; i < frames.length; i++) {
      const [ax, ay] = [frames[i - 1][0] + frames[i - 1][2] / 2, frames[i - 1][1] + frames[i - 1][3] / 2], [bx, by] = [frames[i][0] + frames[i][2] / 2, frames[i][1] + frames[i][3] / 2];
      const len = Math.hypot(bx - ax, by - ay), dx = (bx - ax) / (len || 1), dy = (by - ay) / (len || 1);
      for (let t = -phase; t < len; t += 8 * u) {
        const s0 = Math.max(0, t), s1 = Math.min(len, t + 4 * u);
        if (s1 - s0 > lw) dashes.push(ax + dx * (s0 + lw / 2), ay + dy * (s0 + lw / 2), ax + dx * (s1 - lw / 2), ay + dy * (s1 - lw / 2), lw, 0.55, r, g, b); // round caps in, so the dash is as long as a butt-capped one
        else if (s1 > s0) dashes.push(ax + dx * (s0 + s1) / 2, ay + dy * (s0 + s1) / 2, ax + dx * (s0 + s1) / 2, ay + dy * (s0 + s1) / 2, lw, 0.55 * ((s1 - s0) / lw), r, g, b);
      }
      phase = (phase + len) % (8 * u);
    }
  }
  frames.forEach(([px, py, pw, ph], i) => {
    const t = Math.min(pw, ph) * 0.18, h = lw / 2;
    if (look !== "minimal") {
      const a = look === "cctv" ? 0.9 : 0.75;
      rect(px - h, py - h, px + pw + h, py + h, a);
      rect(px - h, py + ph - h, px + pw + h, py + ph + h, a);
      rect(px - h, py + h, px + h, py + ph - h, a);
      rect(px + pw - h, py + h, px + pw + h, py + ph - h, a);
    }
    const k = tw / 2;
    for (const [ax, ay, dx, dy] of [[px, py, 1, 1], [px + pw, py, -1, 1], [px, py + ph, 1, -1], [px + pw, py + ph, -1, -1]]) {
      rect(ax - dx * k, ay - k, ax + dx * t, ay + k, 1); // the corner ticks, square at the corner
      rect(ax - k, ay, ax + k, ay + dy * t, 1);
    }
    if (look !== "minimal") {
      const label = `${look === "cctv" ? "OBJ_" + String(i + 1).padStart(2, "0") : "object " + (i + 1)} ${(0.78 + random() * 0.21).toFixed(2)}`;
      if (look === "ai") texts.push({ text: label, x: px + 5 * u, y: py - fs - 4 * u, colour: [17, 17, 17] }); // on a tab of the box's colour, sized when the type is measured
      else texts.push({ text: label, x: px, y: py - fs - 5 * u, colour });
    }
    if (look === "cctv") {
      const cx = px + pw / 2, cy = py + ph / 2;
      rect(cx - 6 * u, cy - h, cx + 6 * u, cy + h, 1);
      rect(cx - h, cy - 6 * u, cx + h, cy + 6 * u, 1);
    }
  });
  if (look === "cctv") {
    texts.push({ text: captionOf(seed), x: 24 * u, y: 22 * u, colour });
    dots.push(W - 40 * u, 30 * u, W - 40 * u, 30 * u, 14 * u, 1, ...REC_RED);
    texts.push({ text: "REC", x: W - 90 * u, y: 22 * u, colour });
  } else if (look === "ai") texts.push({ text: `${frames.length} objects · ${(28 + random() * 14).toFixed(0)} ms`, x: 24 * u, y: H - fs - 22 * u, colour });
  return { lines, dashes, dots, texts, fs };
}

/** The type set on one canvas at the drawn size, each text in a cell of its own: where each cell lies and goes. */
function typeAtlas(texts: readonly Text[], fs: number, k: number, family: string) {
  const size = fs * k, pad = 2, probe = new OffscreenCanvas(1, 1).getContext("2d");
  if (!probe) throw new Error("No 2D canvas to set the type on.");
  probe.font = `500 ${size}px ${family}`;
  const cells = texts.map((t) => ({ t, w: Math.ceil(probe.measureText(t.text).width + 1) + pad * 2, h: Math.ceil(size * 1.3) + pad * 2 }));
  const width = Math.max(1, ...cells.map((c) => c.w)), height = Math.max(1, cells.reduce((s, c) => s + c.h, 0));
  const canvas = new OffscreenCanvas(width, height), g = canvas.getContext("2d")!;
  g.font = `500 ${size}px ${family}`;
  g.textBaseline = "top";
  let y = 0;
  const placed = cells.map(({ t, w, h }) => {
    const x = t.x * k, top = t.y * k, fx = x - Math.floor(x), fy = top - Math.floor(top);
    g.fillStyle = `rgb(${t.colour.join(",")})`;
    g.fillText(t.text, pad + fx, y + pad + fy);
    const cell = { dest: [Math.floor(x) - pad, Math.floor(top) - pad, w, h], from: [0, y], width: probe.measureText(t.text).width / k };
    y += h;
    return cell;
  });
  return { bitmap: canvas.transferToImageBitmap(), placed };
}

const TYPE = `
uniform sampler2D u_below;
uniform sampler2D u_type;
uniform vec4 u_dest[${MOST_TEXTS}];
uniform vec2 u_from[${MOST_TEXTS}];
uniform int u_count;
void main() {
  ivec2 p = ivec2(gl_FragCoord.xy), s = textureSize(u_type, 0);
  vec3 c = texelFetch(u_below, p, 0).rgb;
  for (int i = 0; i < ${MOST_TEXTS}; i++) {
    if (i >= u_count) break;
    vec4 d = u_dest[i];
    vec2 q = vec2(p) - d.xy;
    float inside = step(0.0, q.x) * step(0.0, q.y) * step(q.x, d.z - 1.0) * step(q.y, d.w - 1.0);
    vec4 t = texelFetch(u_type, clamp(ivec2(u_from[i] + q), ivec2(0), s - 1), 0);
    c = mix(c, t.rgb, t.a * inside);
  }
  o_col = vec4(c, 1.0);
}`;

const trackerEffect: Effect = {
  shaders: [TYPE, ...TONED_SHADERS],
  async render(gpu, input) {
    const { width: W, height: H } = input.full, { values } = input, look = choice(values, "look"), colour = COLOURS[choice(values, "colour")] ?? COLOURS.white;
    const h = Math.max(8, Math.round((GRID * H) / W)), boxes = trackBoxes(readGrid(gpu, input.source, GRID, h), GRID, h, num(values, "boxes"), num(values, "sens"));
    const overlay = overlayOf(boxes, GRID, h, W, H, look, colour, input.seed), kx = input.size.width / W, ky = input.size.height / H;
    const family = overlay.texts.length ? await monoFamily() : "";
    const atlas = overlay.texts.length ? typeAtlas(overlay.texts, overlay.fs, ky, family) : null;
    if (atlas && look === "ai") {
      // each label's tab, as wide as its type, under the label
      const u = Math.min(W, H) / 1000;
      overlay.texts.forEach((t, i) => {
        if (i >= boxes.length) return;
        const x0 = t.x - 5 * u, y0 = t.y - 4 * u, w = atlas.placed[i].width + 10 * u, hh = overlay.fs + 8 * u;
        overlay.lines.push(x0 + w / 2, y0 + hh / 2, w, hh, 0, 1, ...colour);
      });
    }
    const scaled = (m: number[]) => {
      const out = Float32Array.from(m);
      for (let i = 0; i < out.length; i += 9) {
        out[i] *= kx;
        out[i + 1] *= ky;
        out[i + 2] *= kx;
        out[i + 3] *= ky;
        out[i + 4] *= ky;
      }
      return out;
    };
    const pic = tonedPicture(gpu, input);
    gpu.marks(pic, "strokes", scaled(overlay.dashes));
    gpu.marks(pic, "rects", scaled(overlay.lines));
    gpu.marks(pic, "strokes", scaled(overlay.dots));
    if (!atlas) return pic;
    const type = gpu.uploadImage(atlas.bitmap), out = gpu.target(input.size.width, input.size.height);
    atlas.bitmap.close();
    gpu.draw(TYPE, out, { u_below: pic, u_type: type, u_dest: atlas.placed.flatMap((p) => p.dest), u_from: atlas.placed.flatMap((p) => p.from), u_count: atlas.placed.length });
    gpu.release(pic, type);
    return out;
  },
};

export default trackerEffect;
