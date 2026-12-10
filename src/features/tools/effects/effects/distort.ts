import { choice, type Effect, type EffectInput, num } from "../engine/effect";
import type { Gpu, Surface } from "../engine/gpu/gpu";
import { TONED_SHADERS, tonedPicture } from "../engine/helpers/toned";

// Distort: the picture bent round a point. Twirl, Bulge, Pinch and Ripple act inside a radius; Polar unrolls the
// picture round the point; Fisheye shows it through a round lens inscribed in the frame, the frame's paper outside
// it. Split first smears the picture along its rows into a fading trail of colour (Colour turns the trail's hues), so
// edges fan out into colour while flat areas keep theirs. Each output pixel reads the picture from a moved point.
// Ported from his `drawDistort`, `lensWarp` and `lensSmear` at their final versions (effects.js at dd71277), except
// Fisheye's lens, which is our own (FIELD): his curve was measured from the post the kind came from.

const MAX_TRAIL = 40;

/** Split: each row read at n offsets, each channel's weights its own (a hue wheel), the first copy kept at 45%. */
const SMEAR = `
uniform sampler2D u_pic;
uniform int u_n;
uniform float u_off[${MAX_TRAIL}];
uniform vec3 u_w[${MAX_TRAIL}];
void main() {
  float w = float(textureSize(u_pic, 0).x), y = gl_FragCoord.y / u_size.y;
  vec3 c = vec3(0.0);
  for (int i = 0; i < u_n; i++) c += u_w[i] * textureLod(u_pic, vec2((gl_FragCoord.x - u_off[i]) / w, y), 0.0).rgb;
  o_col = vec4(c, 1.0);
}`;

const WARP = `
uniform sampler2D u_pic;
uniform vec2 u_full;
uniform int u_mode;
uniform vec2 u_c;
uniform float u_R;
uniform float u_a;
uniform float u_rmax;
uniform vec2 u_fish; // the disc's radius, half the field of view
uniform vec3 u_paper;
const float TAU = 6.283185307179586;
void main() {
  vec2 P = gl_FragCoord.xy * u_full / u_size, d = P - u_c, q = P;
  float r = length(d), cover = 1.0, t = r / u_R;
  if (u_mode == 5) { // Fisheye: see FIELD
    float ro = r / u_fish.x, th = u_fish.y;
    float g = th < 1e-4 || ro >= 1.0 ? 1.0 : ro < 1e-4 ? th / tan(th) : tan(ro * th) / (ro * tan(th));
    q = u_c + d * g;
    cover = clamp(u_fish.x - r + 0.5, 0.0, 1.0); // a soft pixel at the rim
  } else if (u_mode == 4) { // Polar: across the frame goes round the point, down the frame goes out from it
    float ph = P.x / u_full.x * TAU - TAU / 4.0, rr = P.y / u_full.y * u_rmax * (0.4 + 0.6 * (1.0 - u_a * 0.5));
    q = u_c + vec2(cos(ph), sin(ph)) * rr;
  } else if (u_mode == 3) { // Ripple: rings that fade out past the radius
    float lam = u_R * 0.12, amp = u_a * lam * 0.35 * exp(-r / (u_R * 1.5));
    if (r > 0.0) q = P + d / r * sin(r / lam * 6.283) * amp;
  } else if (r < u_R) {
    if (u_mode == 0) { // Twirl
      float ang = u_a * 5.0 * (1.0 - t) * (1.0 - t), c = cos(ang), s = sin(ang);
      q = u_c + vec2(d.x * c - d.y * s, d.x * s + d.y * c);
    } else { // Bulge, Pinch
      float k = u_mode == 1 ? 1.0 + u_a * 1.6 : 1.0 / (1.0 + u_a * 1.6), f = r > 0.0 ? pow(t, k - 1.0) : 1.0;
      q = u_c + d * (1.0 - (1.0 - f) * smooth01(1.0, 0.85, t));
    }
  }
  vec3 c = textureLod(u_pic, q / u_full, 0.0).rgb;
  o_col = vec4(mix(u_paper, c, cover), 1.0);
}`;

const MODES: Readonly<Record<string, number>> = { twirl: 0, bulge: 1, pinch: 2, ripple: 3, polar: 4, fisheye: 5 };

/**
 * Fisheye's lens, at Amount 1: half its field of view (75°). The lens is an equidistant fisheye looking at the picture:
 * a pixel ro of the way to the disc's rim sees the angle ro × Amount × FIELD off the middle, which on the picture lies
 * that angle's tangent out, scaled so the rim sees the picture under it. The middle is magnified (1.7× at Amount 0.8,
 * 2.9× at 1) and the rim squeezed; Amount 0 leaves the picture as it is.
 */
const FIELD = (75 * Math.PI) / 180;

/** The trail's offsets (draw pixels, each pixel reads the row at x - offset) and each channel's weights. */
function trail(split: number, hue: number, full: number, scale: number) {
  const L = split * 0.25 * full, n = Math.max(6, Math.min(MAX_TRAIL, Math.ceil(L / 1.5))), keep = 0.45;
  const off = new Float32Array(MAX_TRAIL), w = new Float32Array(MAX_TRAIL * 3), sums = [0, 0, 0];
  for (let i = 0; i < n; i++) {
    const u = i / (n - 1), env = Math.exp(-1.5 * u), h = hue + i / n;
    off[i] = (u - 0.3) * L * scale;
    for (let c = 0; c < 3; c++) {
      w[i * 3 + c] = env * (0.5 + 0.5 * Math.cos(2 * Math.PI * (h - c / 3))) ** 3;
      sums[c] += w[i * 3 + c];
    }
  }
  for (let i = 0; i < n; i++) for (let c = 0; c < 3; c++) w[i * 3 + c] = (w[i * 3 + c] * (1 - keep)) / sums[c] + (i === 0 ? keep : 0);
  return { n, off, w };
}

function render(gpu: Gpu, input: EffectInput): Surface {
  const { width: W, height: H } = input.full, { width: w, height: h } = input.size, { values } = input;
  const mode = choice(values, "mode"), a = num(values, "amount"), radius = num(values, "radius"), split = num(values, "split");
  const c = [num(values, "cx") * W, num(values, "cy") * H];
  let pic = tonedPicture(gpu, input);
  if (split > 0) {
    const { n, off, w: weights } = trail(split, num(values, "hue"), Math.min(W, H), w / W);
    const smeared = gpu.target(w, h);
    gpu.draw(SMEAR, smeared, { u_pic: pic, u_n: n, u_off: off, u_w: weights });
    gpu.release(pic);
    pic = smeared;
  }
  const out = gpu.target(w, h);
  gpu.draw(WARP, out, {
    u_pic: pic,
    u_full: [W, H],
    u_mode: MODES[mode] ?? 0,
    u_c: c,
    u_R: radius * Math.hypot(W, H) * 0.5,
    u_a: a,
    u_rmax: Math.hypot(Math.max(c[0], W - c[0]), Math.max(c[1], H - c[1])),
    u_fish: [Math.max(2, radius * Math.min(W, H) * 0.5), a * FIELD],
    u_paper: input.colours.paper.map((v) => v / 255),
  });
  gpu.release(pic);
  return out;
}

const distort: Effect = { shaders: [...TONED_SHADERS, SMEAR, WARP], render };

export default distort;
