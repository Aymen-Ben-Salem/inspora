import { choice, type Effect, num } from "../engine/effect";
import { averagedMain } from "../engine/helpers/averaged";
import { bandPick } from "../engine/helpers/band";
import { subjectOf } from "../engine/helpers/subject";
import { TONED_SHADERS, tonedPicture } from "../engine/helpers/toned";
import { mulberry32, valueNoise } from "../engine/random";

// Dust: the picture blowing away as specks in the wind. The picture is cut into small cells; past a ragged front, cells
// go, and each leaves a few specks of its colour, carried further, smaller and fainter the further the cell lay past
// the front, on a wind that curls. Place › Auto starts the band from the side with the least subject, as deep as the
// gap there allows; on a busy photo it keeps Direction and eases toward Position. Ported from his `drawDust` with its
// Nov 29 fix (effects.js at dd71277), kept as it is. The CPU plays his random sequence out, in his order, into the cells
// that go and the specks they leave; the GPU draws the cells that stay and lays the specks over them in turn.

const WRAP = 1024;

/** 1D noise along one side, a few octaves, 0..1: `n` values from the sequence (his `edgeNoise`). */
function edgeNoise(n: number, random: () => number): Float32Array {
  const out = new Float32Array(n);
  for (const [f, amp] of [[6, 0.5], [23, 0.3], [97, 0.2]]) {
    const pts = Array.from({ length: f + 2 }, () => random());
    for (let i = 0; i < n; i++) {
      const t = (i / n) * f, i0 = t | 0, u = t - i0, w = u * u * (3 - 2 * u);
      out[i] += amp * (pts[i0] + (pts[i0 + 1] - pts[i0]) * w);
    }
  }
  return out;
}

export type Blown = {
  /** The cells, `across` × `down` along the run's own frame, 255 where the cell went. */
  gone: Uint8Array;
  across: number;
  down: number;
  /** A cell's side, pixels. */
  cell: number;
  /** For each cell that went, the pixel its colour is read from: x, y. */
  from: Float32Array;
  /** Each speck: its centre x, y in the frame's pixels, its side, its opacity, and the cell that left it. */
  specks: Float32Array;
};

/**
 * The cells that go past the front and the specks they leave, from his random sequence and in his order. The run is
 * `dir` (the way the wind blows), the front at `at` of it.
 */
export function blowAway(seed: number, values: { spread: number; size: number; edge: number }, dir: string, at: number, W: number, H: number): Blown {
  const { spread, size, edge } = values, random = mulberry32(seed * 89 + 5), ox = random() * 90, oy = random() * 90;
  const horiz = dir === "right" || dir === "left", L = horiz ? W : H, A = horiz ? H : W, flip = dir === "left" || dir === "up";
  const xy = (u: number, v: number) => {
    const uu = flip ? L - u : u;
    return horiz ? [uu, v] : [v, uu];
  };
  const cs = Math.max(1.5, H * (0.004 + 0.02 * size)), nu = Math.ceil(L / cs), nv = Math.ceil(A / cs), en = edgeNoise(nv + 1, random), en2 = edgeNoise(nv + 1, random);
  const front = Float32Array.from({ length: nv + 1 }, (_, j) => at * L + (en[j] - 0.5) * edge * L * 0.3 + (en2[j] - 0.5) * edge * cs * 6);
  const gone = new Uint8Array(nu * nv), from: number[] = [], specks: number[] = [];
  for (let j = 0; j < nv; j++)
    for (let i = 0; i < nu; i++) {
      // clumps: islands that still hold, holes that already went
      const u = (i + 0.5) * cs, v = (j + 0.5) * cs, g = valueNoise((u / L) * 9 + ox, (v / L) * 9 + oy) * 0.6 + valueNoise((u / L) * 27 + oy, (v / L) * 27 + ox) * 0.4;
      const dd = u - front[j] + (g - 0.5) * edge * L * 0.35 + (random() - 0.5) * cs * 3 * edge;
      if (dd < 0) continue;
      gone[j * nu + i] = 255;
      const t = Math.min(1, dd / Math.max(cs, (L - front[j]) * 1.1)), [px, py] = xy(Math.min(L - 1, u), Math.min(A - 1, v)), cellAt = from.length / 2;
      from.push(px | 0, py | 0);
      const n = t < 0.08 ? 1 : 1 + Math.floor(random() * (1 + 5 * t)), sz = (cs * (1 - 0.6 * t ** 0.7)) / Math.sqrt(n), al = 1 - t ** 1.6;
      for (let q = 0; q < n; q++) {
        // the wind curls with how far a speck has gone
        const sp = 0.6 + 0.8 * random(), du = spread * L * 0.45 * t ** 1.3 * sp + (n > 1 ? (random() - 0.5) * cs * 3 * t : 0), wind = (valueNoise((u / L) * 2.2 + ox + t * 1.5, (v / L) * 2.2 + oy) - 0.5) * 2;
        const dv = spread * A * (0.45 * wind - 0.12) * t ** 1.2 * sp + (random() - 0.5) * cs * (0.5 + 4 * t);
        const [cx, cy] = xy(u + du, v + dv), side = sz * (0.7 + 0.6 * random()), opacity = al * (0.75 + 0.25 * random());
        specks.push(cx, cy, side, opacity, cellAt);
      }
    }
  return { gone, across: nu, down: nv, cell: cs, from: Float32Array.from(from), specks: Float32Array.from(specks) };
}

// The cells that stayed show the picture; the rest is the backdrop
const STAYED = `
uniform sampler2D u_pic;
uniform sampler2D u_gone;
uniform vec2 u_full;
uniform vec3 u_paper;
uniform float u_cell;
uniform bool u_horiz;
uniform bool u_flip;
vec3 shade(vec2 at) {
  ivec2 P = clamp(ivec2(floor(at + 0.5)), ivec2(0), ivec2(u_full) - 1), n = textureSize(u_gone, 0);
  float along = u_horiz ? u_full.x : u_full.y, uu = float(u_horiz ? P.x : P.y), u = u_flip ? along - 1.0 - uu : uu, v = float(u_horiz ? P.y : P.x);
  ivec2 c = min(ivec2(int(u / u_cell), int(v / u_cell)), n - 1);
  return texelFetch(u_gone, c, 0).r > 0.5 ? u_paper / 255.0 : texelFetch(u_pic, P, 0).rgb;
}
${averagedMain("shade")}`;

// The colour of each cell that went, from the pixel it is read at
const COLOURS = `
uniform sampler2D u_pic;
uniform sampler2D u_from;
void main() { o_col = vec4(texelFetch(u_pic, ivec2(texelFetch(u_from, ivec2(gl_FragCoord.xy), 0).rg), 0).rgb, 1.0); }`;

const dustEffect: Effect = {
  shaders: [STAYED, COLOURS, ...TONED_SHADERS],
  render(gpu, input) {
    const { width: W, height: H } = input.full, { values, colours } = input, edge = num(values, "edge");
    let dir = choice(values, "dir"), at = num(values, "at");
    if (choice(values, "aim") !== "point") {
      // the side with the least subject, the band as wide as the gap there allows (a quarter to almost half the frame)
      const S = subjectOf(gpu, input.source, input.full), toward = { right: [-1, 0], left: [1, 0], down: [0, -1], up: [0, 1] } as const;
      const order = [dir, ...(["right", "left", "down", "up"] as const).filter((d) => d !== dir)] as (keyof typeof toward)[];
      const p = bandPick(S, W, H, order.map((d) => toward[d]), 0.24, 0.45, 0.04 + 0.12 * edge);
      if (S.conf > 0.3) {
        dir = order[p.i];
        at = 1 - p.w;
      } else at += (1 - p.w - at) * S.conf;
    }
    const blown = blowAway(input.seed, { spread: num(values, "spread"), size: num(values, "size"), edge }, dir, at, W, H);
    const pic = tonedPicture(gpu, input, W, H), gone = gpu.upload(blown.across, blown.down, "r8", blown.gone);
    const out = gpu.target(input.size.width, input.size.height), horiz = dir === "right" || dir === "left";
    gpu.draw(STAYED, out, { u_pic: pic, u_gone: gone, u_full: [W, H], u_paper: colours.paper, u_cell: blown.cell, u_horiz: horiz, u_flip: dir === "left" || dir === "up" });
    gpu.release(gone);
    const cells = blown.from.length / 2;
    if (cells) {
      const rows = Math.ceil(cells / WRAP), at4 = new Float32Array(WRAP * rows * 4);
      for (let c = 0; c < cells; c++) at4.set([blown.from[c * 2], blown.from[c * 2 + 1]], c * 4);
      const from = gpu.upload(WRAP, rows, "rgba32f", at4), read = gpu.target(WRAP, rows);
      gpu.draw(COLOURS, read, { u_pic: pic, u_from: from });
      const rgb = gpu.read(read) as Uint8Array, kx = input.size.width / W, ky = input.size.height / H, specks = blown.specks, laid = new Float32Array((specks.length / 5) * 9);
      gpu.release(from, read);
      for (let s = 0, o = 0; s < specks.length; s += 5, o += 9) {
        const c = specks[s + 4] * 4;
        laid.set([specks[s] * kx, specks[s + 1] * ky, specks[s + 2] * ky, specks[s + 2] * ky, 0, specks[s + 3], rgb[c], rgb[c + 1], rgb[c + 2]], o);
      }
      gpu.marks(out, "specks", laid);
    }
    gpu.release(pic);
    return out;
  },
};

export default dustEffect;
