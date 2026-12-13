import { type Effect, type EffectInput, choice, num } from "../engine/effect";
import type { Gpu, Surface } from "../engine/gpu/gpu";
import { blur, smooth } from "../engine/grid";
import { readGrid } from "../engine/helpers/read";
import { subjectGrid } from "../engine/helpers/subject";
import { softened } from "../engine/helpers/soft";
import { TONED_SHADERS, tonedPicture } from "../engine/helpers/toned";
import { mulberry32, valueNoise as N } from "../engine/random";

// Foggy window: a pane misted over and wiped clear by hand. The mist is the picture softened (Fog sets how far) and
// lifted toward a cool haze lit by the scene round it, so a night street keeps its glow. The wipe is three
// overlapping finger strokes rubbed back and forth, or one stroke: their outlines wander, swell and pinch, with a
// ragged edge where the glass mists back, a thin brighter rim of pushed-aside condensation just outside, and faint
// smears inside. Drips run down from the wipe's lower edge and from higher up, each ending in a heavy drop; then drops
// lie everywhere, sizes skewed small and fewer inside the wipe, each a small lens showing the sharp picture upside
// down. Place › Auto puts the wipe on the picture's subject, sized to it at Wipe size's default and larger or smaller
// with it, the slider's ends still its ends; Place › Point puts it at Across and Down.
//
// Ported from his `drawFogPane` at its final version (the Nov 29 fix, effects.js at dd71277). The wipe, the drips
// and the drops are laid out here as he lays them out, from the same random stream (where a drop may fall depends on
// the wipe, so the wipe's edge is worked out here too); the GPU draws the mist and then the drops. Fixed from his:
//  - his wipe found the subject only while Across and Down sat at their defaults, so dragging either through its
//    default snapped the wipe to the subject; Place chooses, as on Lens, Shatter and Kaleidoscope.
//  - his subject estimate read 16 points of the stage, so the wipe moved with the size drawn (an export could place it
//    elsewhere than the stage); ours reads the shared subject grid, every pixel of a cell averaged.
//  - his wipe took the subject's size only while Wipe size sat at its default, so dragging the slider through it
//    jumped the wipe between the subject's size and the slider's; under Auto the slider scales the subject's size.

const MAX_SEGS = 3;
const MAX_DRIPS = 20;
const DROPS_WIDE = 128;
const LIST_WIDE = 1024;
/**
 * Wipe size's range and default, as its row in the effects table gives them (table.test.ts holds the two
 * together): written here so the effect, and the script the Code export carries, need none of the table.
 */
export const WIPE_SIZE = { min: 0.1, max: 0.6, value: 0.3 } as const;

/**
 * Wipe size under Place › Auto: the subject's own size (`fit`) at the slider's default, the slider's ends at its ends,
 * and evenly between, so every step of the slider moves the wipe.
 */
function autoSize(size: number, fit: number): number {
  const { min, max, value } = WIPE_SIZE;
  return size <= value ? min + ((size - min) * (fit - min)) / (value - min) : fit + ((size - value) * (max - fit)) / (max - value);
}

const MIST = `
uniform sampler2D u_pic;
uniform sampler2D u_fogged;
uniform sampler2D u_haze;
uniform sampler2D u_noise;
uniform vec2 u_full;
uniform int u_segs;
uniform vec4 u_seg[${MAX_SEGS}];
uniform vec4 u_segShape[${MAX_SEGS}];
uniform vec4 u_box;
uniform vec4 u_wipe; // edge, rag, noise frequency, rim width
uniform float u_no;
uniform int u_drips;
uniform vec4 u_drip[${MAX_DRIPS * 3}];
uniform float u_a0;
uniform float u_fog;
uniform float u_sf;
uniform float u_st;
float N(float x, float y) { return vnoise(u_noise, vec2(x, y)); }
vec3 at(sampler2D t, vec2 X) { return textureLod(t, (X + 0.5) / u_full, 0.0).rgb * 255.0; }
// how far X lies outside the strokes (u_seg: a stroke's ends; u_segShape: its half thickness, two noise phases and
// how far its middle line wanders), each outline wandering, swelling and pinching along the stroke
float strokes(vec2 X) {
  float d = 1e9;
  for (int i = 0; i < ${MAX_SEGS}; i++) {
    if (i >= u_segs) break;
    vec4 g = u_seg[i], f = u_segShape[i];
    vec2 v = g.zw - g.xy;
    float L = length(v);
    vec2 e = v / L, p = X - g.xy;
    float al = dot(p, e), h = clamp(al / L, 0.0, 1.0), sp = p.y * e.x - p.x * e.y, ap = al < 0.0 ? al : al > L ? al - L : 0.0;
    float off = f.x * f.w * (N(h * 3.1 + f.y, f.z) - 0.5) * 2.0;
    float thk = 1.0 + 0.16 * (N(h * 5.3 + f.z, f.y + 7.0) - 0.5) * 2.0 + 0.07 * (N(h * 17.0 + f.y, f.z + 3.0) - 0.5) * 2.0;
    d = min(d, length(vec2(ap, sp - off)) - f.x * thk);
  }
  return d;
}
void main() {
  vec2 X = gl_FragCoord.xy * u_full / u_size - 0.5;
  float H = u_full.y, u = H / 1000.0, edge = u_wipe.x, fq = u_wipe.z, rimW = u_wipe.w;
  // the clear mask: the wipe, brushy and ragged where it mists back
  float m = 0.0, dw = 1e9;
  if (u_segs > 0 && X.x >= u_box.x && X.y >= u_box.y && X.x <= u_box.z && X.y <= u_box.w) {
    float nz = N(X.x * fq + u_no, X.y * fq + u_no) * 0.55 + N(X.x * fq * 3.3 + 7.0, X.y * fq * 3.3 + 3.0) * 0.33 + N(X.x * fq * 11.0 + 1.0, X.y * fq * 9.0 + 5.0) * 0.12;
    dw = strokes(X) + (nz - 0.5) * 2.0 * u_wipe.y;
    if (dw < edge) m = 1.0 - smooth01(-edge, edge, dw);
  }
  float wipe = m;
  // the drips (u_drip, three a drip: its start, end and length; its half width and first wave; its second wave and kink)
  for (int i = 0; i < ${MAX_DRIPS}; i++) {
    if (i >= u_drips) break;
    vec4 a = u_drip[i * 3], b = u_drip[i * 3 + 1], c = u_drip[i * 3 + 2];
    if (X.y < max(0.0, floor(a.y)) || X.y > min(H - 1.0, ceil(a.z))) continue;
    float y = X.y, t = (y - a.y) / a.w, hw = b.x * (0.55 + 0.45 * t) * smooth01(0.0, b.x * 3.0, y - a.y);
    float cx = a.x + b.w * (sin((y - a.y) * b.y + b.z) - sin(b.z)) + b.w * 0.2 * (sin((y - a.y) * c.x + c.y) - sin(c.y));
    if (c.z > 0.0) cx += c.w * smooth01(c.z - u * 5.0, c.z + u * 5.0, y); // a sideways jog where the drop met dry glass
    m = max(m, clamp(hw - abs(X.x - cx) + 0.5, 0.0, 1.0) * 0.97);
  }
  // the mist: the softened picture lifted toward a haze lit by the scene round it, a little uneven, a little greyer
  vec3 B = at(u_fogged, X), A = at(u_haze, X), sharp = texelFetch(u_pic, ivec2(gl_FragCoord.xy), 0).rgb * 255.0;
  float a = u_a0 * (1.0 + 0.25 * (N(X.x * 3.2 / H + 40.0, X.y * 3.2 / H + 17.0) - 0.5));
  vec3 lit = 0.5 * A + 0.5 * vec3(222.0, 227.0, 236.0) * (0.35 + 0.65 * (A.r + A.g + A.b) / 765.0 + 0.25);
  vec3 f = B + (lit - B) * a;
  f += ((f.r + f.g + f.b) / 3.0 - f) * 0.4 * u_fog;
  if (dw > -edge && dw < edge + rimW * 3.0) { // the condensation pushed aside, piled in a thin, uneven rim just outside the wipe
    float rv = 0.1 * min(1.0, u_fog * 2.0) * exp(-pow((dw - edge * 0.7) / rimW, 2.0)) * smooth01(0.25, 0.75, N(X.x * fq * 4.0 + 21.0, X.y * fq * 4.0 + 2.0));
    f += (max(lit, f) * 1.08 - f) * rv * 2.2;
  }
  if (m <= 0.0) { o_col = vec4(clamp(f, 0.0, 255.0) / 255.0, 1.0); return; }
  vec3 c = sharp;
  float mm = m;
  if (wipe > 0.0) { // inside the wipe: soft, broad finger smears and a thin haze left behind
    float s1 = N(X.x * u_st + 3.0, X.y * u_sf + 11.0 + 0.7 * N(X.x * u_st * 1.2 + 40.0, X.y * u_sf * 0.05 + 8.0));
    float g1 = smooth01(0.3, 0.65, N(X.x * u_st * 3.0 + 9.0, X.y * u_sf * 0.22 + 5.0));
    float lt = 0.045 * smooth01(0.5, 0.9, s1) * g1 * wipe, dk = 0.05 * smooth01(0.5, 0.1, s1) * (0.4 + 0.6 * g1) * wipe;
    c += (255.0 - c) * lt - c * dk;
    mm = m * (1.0 - min(1.0, u_fog * 1.6) * wipe * (0.07 + 0.1 * N(X.x * u_st * 1.5 + 30.0, X.y * u_sf * 0.4 + 12.0)));
  }
  o_col = vec4(clamp(f + (c - f) * mm, 0.0, 255.0) / 255.0, 1.0);
}`;

const DROPS = `
uniform sampler2D u_misted;
uniform sampler2D u_pic;
uniform sampler2D u_drops;
uniform sampler2D u_cells;
uniform sampler2D u_list;
uniform vec2 u_full;
uniform float u_gc;
uniform float u_fs;
vec3 pic(vec2 X) { return textureLod(u_pic, (X + 0.5) / u_full, 0.0).rgb * 255.0; }
void main() {
  vec2 X = gl_FragCoord.xy * u_full / u_size - 0.5;
  float u = u_full.y / 1000.0;
  vec3 d = texelFetch(u_misted, ivec2(gl_FragCoord.xy), 0).rgb * 255.0;
  vec4 cell = texelFetch(u_cells, ivec2(floor(X / u_gc)), 0);
  int start = int(cell.x), count = int(cell.y);
  for (int k = 0; k < count; k++) { // the drops over this cell, in the order they fell (u_drops: a drop's middle and radii)
    int l = start + k, id = int(texelFetch(u_list, ivec2(l % ${LIST_WIDE}, l / ${LIST_WIDE}), 0).r);
    vec4 D = texelFetch(u_drops, ivec2(id % ${DROPS_WIDE}, id / ${DROPS_WIDE}), 0);
    vec2 dd = X + 0.5 - D.xy, q = dd / D.zw;
    float rho = length(q), rm = min(D.z, D.w), cov = clamp((1.0 - rho) * rm / u_fs + 0.5, 0.0, 1.0);
    if (cov <= 0.0) continue;
    vec2 S = D.xy - dd * 2.4 - vec2(0.0, D.w * 0.3); // upside down and shrunk, a touch of the view from above
    vec3 p = pic(S);
    p += (d - p) * 0.3; // a drop is not quite clear
    vec2 n = rho > 0.0 ? q / rho : vec2(0.0);
    float rim = smooth01(0.7, 0.97, rho) * (0.55 + 0.45 * clamp(0.5 + 0.35 * n.x + 0.6 * n.y, 0.0, 1.0)); // darkest low and right
    float ca = smooth01(0.3, 0.7, rho) * (1.0 - smooth01(0.78, 0.95, rho)) * smooth01(0.15, 0.85, n.y) * 0.28; // light gathered inside the bottom
    p *= 1.0 - 0.55 * rim;
    p += (255.0 - p) * ca;
    float spec = smooth01(1.2 * u, 4.0 * u, rm), hl = spec * 0.75 * (1.0 - smooth01(0.07, 0.2, length(q + vec2(0.36, 0.42))))
      + 0.25 * spec * smooth01(0.82, 0.92, rho) * (1.0 - smooth01(0.92, 1.0, rho)) * clamp(-0.7 * n.x - 0.7 * n.y, 0.0, 1.0); // the speck, and a thin lit edge up left
    p += (255.0 - p) * hl;
    d += (p - d) * cov;
  }
  o_col = vec4(clamp(d, 0.0, 255.0) / 255.0, 1.0);
}`;

type Seg = { x0: number; y0: number; x1: number; y1: number; half: number; p1: number; p2: number; wander: number };
type Drop = [number, number, number, number];
type Box = { x: number; y: number; w: number; h: number };

/** Where Place › Auto puts the wipe, per grid, tone and shape, in fractions of the frame. */
const subjects = new WeakMap<Uint8Array, Map<string, Box>>();

/**
 * Where Place › Auto puts the wipe, in full pixels: the weighted middle and a robust box (10th
 * to 90th percentile) of where the frame differs from its edge ring (a Coons patch of its four sides, so a plain ground
 * or a vignette counts as ground) and where it is sharp, lit parts a little preferred, with a mild pull to the middle.
 * It is kept in fractions of the frame, so a render of the same shape at another size (an export after the stage)
 * puts the wipe in the same place.
 */
function wipeSubject(grid: Uint8Array, cols: number, rows: number, input: EffectInput): Box {
  const { width: W, height: H } = input.full, { contrast, light, invert } = input.tone, key = `${contrast}|${light}|${invert}|${W / H}`;
  const inPixels = (b: Box): Box => ({ x: b.x * W, y: b.y * H, w: b.w * W, h: b.h * H });
  let byTone = subjects.get(grid);
  if (!byTone) subjects.set(grid, (byTone = new Map()));
  const hit = byTone.get(key);
  if (hit) return inPixels(hit);
  const n = cols * rows, C = [new Float32Array(n), new Float32Array(n), new Float32Array(n)], L = new Float32Array(n);
  const tone = (v: number) => {
    const x = (v - 128) * contrast + 128 + light * 255;
    return Math.min(255, Math.max(0, Math.round(invert ? 255 - x : x))) / 255;
  };
  for (let k = 0; k < n; k++) {
    for (let c = 0; c < 3; c++) C[c][k] = tone(grid[k * 4 + c]);
    L[k] = 0.2126 * C[0][k] + 0.7152 * C[1][k] + 0.0722 * C[2][k];
  }
  const ring = Math.max(1, Math.round(rows * 0.06)), Dd = new Float32Array(n);
  for (const G of C) {
    const B = blur(G, cols, rows, 1), top = new Float32Array(cols), bot = new Float32Array(cols), lef = new Float32Array(rows), rig = new Float32Array(rows);
    for (let x = 0; x < cols; x++) {
      let a = 0, c = 0;
      for (let y = 0; y < ring; y++) {
        a += B[y * cols + x];
        c += B[(rows - 1 - y) * cols + x];
      }
      top[x] = a / ring;
      bot[x] = c / ring;
    }
    for (let y = 0; y < rows; y++) {
      let a = 0, c = 0;
      for (let x = 0; x < ring; x++) {
        a += B[y * cols + x];
        c += B[y * cols + cols - 1 - x];
      }
      lef[y] = a / ring;
      rig[y] = c / ring;
    }
    const c00 = top[0], c10 = top[cols - 1], c01 = bot[0], c11 = bot[cols - 1];
    for (let y = 0; y < rows; y++) {
      const v = y / (rows - 1);
      for (let x = 0; x < cols; x++) {
        const u = x / (cols - 1), i = y * cols + x;
        const g = (1 - v) * top[x] + v * bot[x] + (1 - u) * lef[y] + u * rig[y] - ((1 - u) * (1 - v) * c00 + u * (1 - v) * c10 + (1 - u) * v * c01 + u * v * c11);
        Dd[i] += (G[i] - g) ** 2;
      }
    }
  }
  const Lb = blur(L, cols, rows, 1), Dt = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    Dd[i] = Math.sqrt(Dd[i]);
    Dt[i] = Math.abs(L[i] - Lb[i]);
  }
  const Ds = blur(Dd, cols, rows, 2), Ts = blur(Dt, cols, rows, 2), q95 = (A: Float32Array) => Math.max(1e-3, A.slice().sort()[Math.floor(n * 0.95)]);
  const qd = q95(Ds), qt = q95(Ts), Sal = new Float32Array(n), a2 = (W / H) ** 2;
  for (let y = 0; y < rows; y++) {
    for (let x = 0; x < cols; x++) {
      const i = y * cols + x, dx = (x + 0.5) / cols - 0.5, dy = (y + 0.5) / rows - 0.48;
      Sal[i] = (0.55 * Math.min(1, Ds[i] / qd) + 0.45 * Math.min(1, Ts[i] / qt)) * (0.7 + 0.3 * Lb[i]) * Math.exp(-(dx * dx * a2 * 0.6 + dy * dy) / 0.18);
    }
  }
  const cut = Sal.slice().sort()[Math.floor(n * 0.8)], xs: [number, number][] = [], ys: [number, number][] = [];
  let sw = 0, mx = 0, my = 0;
  for (let y = 0; y < rows; y++) {
    for (let x = 0; x < cols; x++) {
      const v = Sal[y * cols + x] - cut;
      if (v <= 0) continue;
      sw += v;
      mx += v * (x + 0.5);
      my += v * (y + 0.5);
      xs.push([x + 0.5, v]);
      ys.push([y + 0.5, v]);
    }
  }
  let box: Box = { x: 0.5, y: 0.45, w: 0.4, h: 0.4 };
  if (sw > 0) {
    const pct = (A: [number, number][], p: number) => {
      A.sort((a, b) => a[0] - b[0]);
      let c = 0;
      for (const [v, w] of A) if ((c += w) >= sw * p) return v;
      return A[A.length - 1][0];
    };
    const bx0 = pct(xs, 0.1), bx1 = pct(xs, 0.9), by0 = pct(ys, 0.1), by1 = pct(ys, 0.9);
    box = { x: mx / sw / cols, y: my / sw / rows, w: (bx1 - bx0) / cols, h: (by1 - by0) / rows };
  }
  byTone.set(key, box);
  return inPixels(box);
}

/** How far a pixel lies outside the strokes, as the GPU works it out (`strokes` in the shader): his `sdf`. */
function strokesAt(segs: readonly Seg[], px: number, py: number): number {
  let d = 1e9;
  for (const g of segs) {
    const vx = g.x1 - g.x0, vy = g.y1 - g.y0, L = Math.hypot(vx, vy), ex = vx / L, ey = vy / L, al = (px - g.x0) * ex + (py - g.y0) * ey, h = Math.min(1, Math.max(0, al / L));
    const sp = (py - g.y0) * ex - (px - g.x0) * ey, ap = al < 0 ? al : al > L ? al - L : 0;
    const off = g.half * g.wander * (N(h * 3.1 + g.p1, g.p2) - 0.5) * 2;
    const thk = 1 + 0.16 * (N(h * 5.3 + g.p2, g.p1 + 7) - 0.5) * 2 + 0.07 * (N(h * 17 + g.p1, g.p2 + 3) - 0.5) * 2;
    d = Math.min(d, Math.hypot(ap, sp - off) - g.half * thk);
  }
  return d;
}

function render(gpu: Gpu, input: EffectInput): Surface {
  const { width: W, height: H } = input.full, { values } = input, u = H / 1000, r = mulberry32(input.seed * 131 + 17), no = r() * 60;
  const fog = num(values, "fog"), cx = num(values, "cx"), cy = num(values, "cy"), size = num(values, "size"), wipeKind = choice(values, "wipe");
  // ---- the wipe
  let sub: Box | null = null;
  if (choice(values, "aim") !== "point") {
    const { cols, rows } = subjectGrid(input.full);
    sub = wipeSubject(readGrid(gpu, input.source, cols, rows), cols, rows, input);
  }
  const fit = sub ? Math.max(0.2, Math.min(0.45, Math.max((sub.h / H) * 1.15, sub.w / H / 1.75))) : 0;
  const sz = sub ? autoSize(size, fit) : size;
  const wx = sub ? sub.x : cx * W, wy = sub ? sub.y : cy * H, segs: Seg[] = [];
  const seg = (mx: number, my: number, hl: number, a: number, half: number, wander: number) =>
    segs.push({ x0: mx - hl * Math.cos(a), y0: my - hl * Math.sin(a), x1: mx + hl * Math.cos(a), y1: my + hl * Math.sin(a), half, p1: r() * 50, p2: r() * 50, wander });
  if (wipeKind === "rub") {
    const t = (sz / 2.4) * H, bw = 1.75 * sz * H;
    for (let j = 0; j < 3; j++) {
      const yy = wy + (j - 1) * t * 0.8, a = (r() - 0.5) * 0.035, x0 = wx - bw / 2 + t / 2 + (r() - 0.5) * 0.24 * bw, x1 = wx + bw / 2 - t / 2 + (r() - 0.5) * 0.24 * bw;
      seg((x0 + x1) / 2, yy, (x1 - x0) / 2, a, t * (0.5 + 0.06 * (r() - 0.5)), 0.16);
    }
  } else if (wipeKind === "stroke") seg(wx, wy, sz * 0.8 * H, -0.06, (sz * 0.42 * H) / 2, 0.12);
  const edge = 0.01 * H + 0.6, rag = 0.011 * H, fq = 9 / H, rimW = 0.006 * H + 0.6;
  let bx0 = W, by0 = H, bx1 = 0, by1 = 0;
  for (const g of segs) {
    const m = g.half * 1.4 + rag + edge * 3;
    bx0 = Math.min(bx0, g.x0 - m, g.x1 - m);
    bx1 = Math.max(bx1, g.x0 + m, g.x1 + m);
    by0 = Math.min(by0, g.y0 - m, g.y1 - m);
    by1 = Math.max(by1, g.y0 + m, g.y1 + m);
  }
  bx0 = Math.max(0, bx0 | 0);
  by0 = Math.max(0, by0 | 0);
  bx1 = Math.min(W - 1, Math.ceil(bx1));
  by1 = Math.min(H - 1, Math.ceil(by1));
  /** Whether the wipe has cleared more than half the mist at a pixel: where a drop may land less often. */
  const wiped = (xx: number, y: number) => {
    if (!segs.length || xx < bx0 || xx > bx1 || y < by0 || y > by1) return false;
    const nz = N(xx * fq + no, y * fq + no) * 0.55 + N(xx * fq * 3.3 + 7, y * fq * 3.3 + 3) * 0.33 + N(xx * fq * 11 + 1, y * fq * 9 + 5) * 0.12;
    return strokesAt(segs, xx, y) + (nz - 0.5) * 2 * rag < 0;
  };
  // ---- drips: wavy trails with a kink or two, from the wipe's lower edge and from higher up; each ends in a heavy drop
  const drips = Math.round(num(values, "drips") * 20), fromWipe = Math.round(drips * 0.4), dripData = new Float32Array(MAX_DRIPS * 12), drops: Drop[] = [];
  for (let i = 0; i < drips; i++) {
    let x0: number, y0: number;
    if (segs.length && i < fromWipe) {
      const g = segs[segs.length - 1], h = 0.06 + (0.88 * (i + 0.15 + 0.7 * r())) / fromWipe;
      x0 = g.x0 + (g.x1 - g.x0) * h;
      y0 = g.y0 + (g.y1 - g.y0) * h + g.half * 0.7;
    } else {
      x0 = r() * W;
      y0 = r() * H * 0.8;
    }
    const len = H * (0.06 + 0.22 * r() ** 1.3) * (0.6 + 0.8 * num(values, "drips")), y1 = Math.min(H + 0.02 * H, y0 + len), hw0 = u * (4 + 2.5 * r()), ph = r() * 9, ph2 = r() * 9;
    const f1 = (2 + 3 * r()) / H, f2 = (20 + 15 * r()) / H, amp = u * (1.5 + 3 * r());
    const kinkAt = r() < 0.5 ? y0 + len * (0.1 + 0.5 * r()) : -1, kink = (r() < 0.5 ? -1 : 1) * u * (4 + 8 * r());
    const xc = (y: number) => x0 + amp * (Math.sin((y - y0) * f1 * 6.283 + ph) - Math.sin(ph)) + amp * 0.2 * (Math.sin((y - y0) * f2 * 6.283 + ph2) - Math.sin(ph2)) + (kinkAt > 0 ? kink * smooth(kinkAt - u * 5, kinkAt + u * 5, y) : 0);
    dripData.set([x0, y0, y1, len, hw0, f1 * 6.283, ph, amp, f2 * 6.283, ph2, kinkAt, kink], i * 12);
    const rx = u * (7 + 6 * r());
    drops.push([xc(y1), y1 + rx * 0.5, rx, rx * (1.2 + 0.2 * r())]);
  }
  // ---- drops: random, power-law sizes, kept from overlapping on a coarse grid, fewer inside the wipe
  const count = Math.min(9000, Math.round(num(values, "drops") * 3400 * (W / H))), gc = Math.max(4, 0.02 * H), gw = Math.ceil(W / gc) + 1, occ = new Map<number, Drop[]>();
  for (const b of drops) {
    const key = ((b[1] / gc) | 0) * gw + ((b[0] / gc) | 0);
    occ.set(key, [...(occ.get(key) ?? []), b]);
  }
  for (let i = 0, tries = 0; i < count && tries < count * 3; tries++) {
    const px = r() * W, py = r() * H, v = r(), rr = H * (v < 0.42 ? 0.0009 + 0.0009 * r() : 0.0016 + 0.0052 * r() ** 2.2) + (r() < 0.025 ? H * 0.003 * r() : 0);
    if (wiped(Math.min(W - 1, px | 0), Math.min(H - 1, py | 0)) && r() > 0.35) continue;
    const ci = (px / gc) | 0, cj = (py / gc) | 0;
    let hit = false;
    for (let jj = cj - 1; jj <= cj + 1 && !hit; jj++) for (let ii = ci - 1; ii <= ci + 1 && !hit; ii++) for (const q of occ.get(jj * gw + ii) ?? []) if (Math.hypot(q[0] - px, q[1] - py) < q[2] + rr + u) (hit = true);
    if (hit) continue;
    const dp: Drop = [px, py, rr, rr * (1 + 0.12 * r())], key = cj * gw + ci, list = occ.get(key);
    drops.push(dp);
    if (list) list.push(dp);
    else occ.set(key, [dp]);
    i++;
  }
  // ---- the GPU: the mist, then the drops over it, each read from the cells its box touches
  const pic = tonedPicture(gpu, input), fogged = softened(gpu, input, H * (0.004 + 0.03 * fog)), haze = softened(gpu, input, H * 0.12);
  const segData = new Float32Array(MAX_SEGS * 4), segShape = new Float32Array(MAX_SEGS * 4);
  segs.forEach((g, i) => {
    segData.set([g.x0, g.y0, g.x1, g.y1], i * 4);
    segShape.set([g.half, g.p1, g.p2, g.wander], i * 4);
  });
  const misted = gpu.target(input.size.width, input.size.height);
  gpu.draw(MIST, misted, {
    u_pic: pic,
    u_fogged: fogged,
    u_haze: haze,
    u_noise: gpu.noise,
    u_full: [W, H],
    u_segs: segs.length,
    u_seg: segData,
    u_segShape: segShape,
    u_box: [bx0, by0, bx1, by1],
    u_wipe: [edge, rag, fq, rimW],
    u_no: no,
    u_drips: drips,
    u_drip: dripData,
    u_a0: 0.14 + 0.5 * fog,
    u_fog: fog,
    u_sf: 1 / (u * 7),
    u_st: 1 / (u * 90),
  });
  gpu.release(fogged, haze);
  const cw = Math.ceil(W / gc) + 1, ch = Math.ceil(H / gc) + 1, cells = new Float32Array(cw * ch * 4), lists: number[][] = Array.from({ length: cw * ch }, () => []);
  drops.forEach(([x, y, rx, ry], id) => {
    const i0 = Math.max(0, Math.floor(x - rx - 1)), i1 = Math.min(W - 1, Math.ceil(x + rx + 1)), j0 = Math.max(0, Math.floor(y - ry - 1)), j1 = Math.min(H - 1, Math.ceil(y + ry + 1));
    if (i0 > i1 || j0 > j1) return;
    for (let cj = Math.floor(j0 / gc); cj <= Math.floor(j1 / gc); cj++) for (let ci = Math.floor(i0 / gc); ci <= Math.floor(i1 / gc); ci++) lists[cj * cw + ci].push(id);
  });
  const flat: number[] = [];
  lists.forEach((l, k) => {
    cells[k * 4] = flat.length;
    cells[k * 4 + 1] = l.length;
    flat.push(...l);
  });
  const dropData = new Float32Array(DROPS_WIDE * Math.max(1, Math.ceil(drops.length / DROPS_WIDE)) * 4);
  drops.forEach((d, i) => dropData.set(d, i * 4));
  const listData = new Float32Array(LIST_WIDE * Math.max(1, Math.ceil(flat.length / LIST_WIDE)));
  listData.set(flat);
  const dropTex = gpu.upload(DROPS_WIDE, dropData.length / (DROPS_WIDE * 4), "rgba32f", dropData), cellTex = gpu.upload(cw, ch, "rgba32f", cells);
  const listTex = gpu.upload(LIST_WIDE, listData.length / LIST_WIDE, "r32f", listData);
  const out = gpu.target(input.size.width, input.size.height);
  gpu.draw(DROPS, out, { u_misted: misted, u_pic: pic, u_drops: dropTex, u_cells: cellTex, u_list: listTex, u_full: [W, H], u_gc: gc, u_fs: W / input.size.width });
  gpu.release(pic, misted, dropTex, cellTex, listTex);
  return out;
}

const fogpane: Effect = { shaders: [...TONED_SHADERS, MIST, DROPS], render };

export default fogpane;
