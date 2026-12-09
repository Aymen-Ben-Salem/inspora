import { choice, type Effect, type EffectInput, num } from "../engine/effect";
import type { Gpu, Surface } from "../engine/gpu/gpu";
import { oklabOfBytes } from "../engine/helpers/oklab";
import { readGrid } from "../engine/helpers/read";
import { type Subject, subjectOf } from "../engine/helpers/subject";
import { TONED_SHADERS, tonedPicture } from "../engine/helpers/toned";

// Kaleidoscope: the picture folded into mirrored wedges round a point, mirrored into the frame's four quarters, or
// spiralled into itself (Droste). With Centre › Subject the pattern stays in the middle of the frame but its wedge is
// cut from the subject, turned to where it holds the most contrast and the most subject, and zoomed so the subject
// fills the star; on a busy picture, where the subject is unsure, it eases back to the middle and no zoom. With
// Centre › Point it is cut round Across and Down. The picture is read up to three times finer than the frame, so a
// close wedge stays sharp. Ported from his `drawKaleido` at its final version (the Nov 29 fix, effects.js at dd71277).

const KALEIDO = `
uniform sampler2D u_pic;
uniform vec2 u_full;
uniform int u_mode;
uniform vec2 u_o;
uniform vec2 u_s;
uniform float u_z;
uniform float u_za;
uniform float u_turn;
uniform float u_wedge;
const float TAU = 6.283185307179586;
void main() {
  // from a point of the output (round u_o) to the point of the picture it shows (round u_s), u_z picture pixels a pixel
  vec2 Y = gl_FragCoord.xy * u_full / u_size, d = Y - u_o, q;
  float a = d.x == 0.0 && d.y == 0.0 ? 0.0 : atan(d.y, d.x);
  if (u_mode == 1) q = u_s - abs(d) * u_z;
  else if (u_mode == 2) { // Droste: each turn of the spiral four times smaller than the last
    float m = min(u_full.x, u_full.y), ph = a + u_turn, ls = log(4.0);
    float tw = log(max(1e-3, length(d)) / (m * 0.5)) * (u_z / u_za) - ph / TAU * ls;
    q = u_s + vec2(cos(ph), sin(ph)) * exp(mod(tw, ls)) * m * 0.5 / 4.0 * 1.6 * u_za;
  } else {
    float ph = mod(a - u_turn, u_wedge);
    if (ph > u_wedge / 2.0) ph = u_wedge - ph;
    ph += u_turn;
    q = u_s + vec2(cos(ph), sin(ph)) * length(d) * u_z;
  }
  o_col = vec4(textureLod(u_pic, q / u_full, 0.0).rgb, 1.0);
}`;

const MODES: Readonly<Record<string, number>> = { kaleido: 0, mirror: 1, droste: 2 };
const TAU = Math.PI * 2;

/**
 * The wedge's way round (radians from the x axis) for a subject at (sx, sy) reaching rs: the half-wedge over which
 * the picture's light and colour vary most, out past the subject's reach, weighed by how much of it is subject.
 */
function wedgeTurn(grid: Uint8Array, subject: Subject, W: number, H: number, sx: number, sy: number, rs: number, wedge: number): number {
  const { cols: C, rows: R, mask } = subject, B = 96;
  const w0 = new Float64Array(B), w1 = new Float64Array(B), w2 = new Float64Array(B), wa = new Float64Array(B), wm = new Float64Array(B);
  for (let j = 0; j < R; j++) {
    for (let i = 0; i < C; i++) {
      const q = j * C + i, dx = ((i + 0.5) / C) * W - sx, dy = ((j + 0.5) / R) * H - sy, r = Math.hypot(dx, dy);
      if (r > rs * 1.15) continue;
      const o = oklabOfBytes(grid[q * 4], grid[q * 4 + 1], grid[q * 4 + 2]), v = o[0] + 0.7 * Math.hypot(o[1], o[2]);
      const out = 0.5 + r / rs, w = (0.08 + mask[q]) * out, a = ((Math.atan2(dy, dx) % TAU) + TAU) % TAU;
      const bin = Math.min(B - 1, Math.floor((a / TAU) * B));
      w0[bin] += w;
      w1[bin] += w * v;
      w2[bin] += w * v * v;
      wa[bin] += out;
      wm[bin] += mask[q] * out;
    }
  }
  const span = Math.max(1, Math.round((wedge / 2 / TAU) * B));
  let best = -1, turn = 0;
  for (let t = 0; t < B; t++) {
    let a0 = 0, a1 = 0, a2 = 0, aa = 0, am = 0;
    for (let k = 0; k < span; k++) {
      const u = (t + k) % B;
      a0 += w0[u];
      a1 += w1[u];
      a2 += w2[u];
      aa += wa[u];
      am += wm[u];
    }
    if (a0 <= 0) continue;
    const mean = a1 / a0, score = Math.sqrt(Math.max(0, a2 / a0 - mean * mean)) * (am / aa) ** 1.5;
    if (score > best) {
      best = score;
      turn = (t / B) * TAU;
    }
  }
  return turn;
}

function render(gpu: Gpu, input: EffectInput): Surface {
  const { width: W, height: H } = input.full, { values } = input, mode = choice(values, "mode");
  const wedge = TAU / Math.round(num(values, "segments"));
  let ox = num(values, "cx") * W, oy = num(values, "cy") * H, sx = ox, sy = oy, za = 1, ta = 0;
  if (choice(values, "aim") !== "point") {
    const S = subjectOf(gpu, input.source, input.full), k = S.conf;
    ox = W / 2;
    oy = H / 2;
    sx = W * (0.5 + k * (S.cx - 0.5));
    sy = H * (0.5 + k * (S.cy - 0.5));
    const rx = Math.max(S.cx - S.x0, S.x1 - S.cx) * W, ry = Math.max(S.cy - S.y0, S.y1 - S.cy) * H;
    const rs = Math.max(rx, ry, 0.08 * H) * 0.95, ro = 0.44 * Math.min(W, H);
    za = 1 + k * (Math.min(1, rs / ro) - 1);
    if (mode === "kaleido" && k > 0) ta = wedgeTurn(readGrid(gpu, input.source, S.cols, S.rows), S, W, H, sx, sy, rs, wedge);
  }
  const z = za / num(values, "zoom");
  // a close wedge reads the picture finer than the frame: up to 3x, 24 million pixels, and the GPU's largest texture
  const { width: w, height: h } = input.size;
  const fine = Math.max(1, Math.min(3, 1 / z, Math.sqrt(2.4e7 / (W * H)), gpu.facts.maxTexture / Math.max(w, h)));
  const pic = tonedPicture(gpu, input, Math.round(w * fine), Math.round(h * fine));
  const out = gpu.target(w, h);
  gpu.draw(KALEIDO, out, {
    u_pic: pic,
    u_full: [W, H],
    u_mode: MODES[mode] ?? 0,
    u_o: [ox, oy],
    u_s: [sx, sy],
    u_z: z,
    u_za: za,
    u_turn: (num(values, "turn") * Math.PI) / 180 + ta,
    u_wedge: wedge,
  });
  gpu.release(pic);
  return out;
}

const kaleido: Effect = { shaders: [...TONED_SHADERS, KALEIDO], render };

export default kaleido;
