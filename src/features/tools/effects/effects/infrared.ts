import { choice, type Effect, num } from "../engine/effect";
import { OWN_PAPER, rgbOf } from "../engine/colour";
import { post } from "../engine/gpu/tone";
import { averagedMain } from "../engine/helpers/averaged";
import { TONED_SHADERS, tonedPicture } from "../engine/helpers/toned";

// Infrared: the picture seen past visible light, pixel by pixel. False colour estimates how brightly leaves would glow
// in near infrared (green beats red and blue) and moves each channel down one (infrared to red, red to green, green to
// blue), Hue leaning the result from red toward pink. Night vision is a green phosphor ramp in a scope's round field,
// glowing as Glow does. X-ray turns the picture negative in a cold cyan with its edges lit. Solarise folds every tone
// back at the middle. Ported from his `drawInfrared` (effects.js at dd71277); the night-vision glow is the tone pass's.

const INFRARED = `
uniform sampler2D u_pic;
uniform vec2 u_full;
uniform int u_mode;
uniform float u_amount;
uniform float u_hue;
uniform float u_scope;
void main() {
  vec3 c = texelFetch(u_pic, ivec2(gl_FragCoord.xy), 0).rgb * 255.0;
  float r = c.r, g = c.g, b = c.b, l = dot(c, LUMA) / 255.0;
  vec3 o;
  if (u_mode == 0) { // false colour: the leaves' glow (green over red and blue) as red
    float ir = clamp((1.6 * g - 0.55 * r - 0.85 * b) / 255.0 + 0.12 + 0.25 * l * (1.0 - b / 255.0), 0.0, 1.0), rr = 255.0 * min(1.0, ir * 1.25);
    o = vec3(rr * 0.92 + r * 0.08, r * (0.8 - 0.3 * u_hue) + rr * 0.22 * u_hue, g * 0.85 + b * 0.15 + rr * 0.35 * u_hue);
  } else if (u_mode == 1) { // night vision, in a round scope laid out on the full render
    float v = min(1.0, pow(l, 0.8) * 1.25), ring = 1.0;
    if (u_scope > 0.0) {
      vec2 at = floor(gl_FragCoord.xy) * u_full / u_size + (u_full / u_size - 1.0) * 0.5; // the full render's pixel this one stands for
      float R = min(u_full.x, u_full.y) * 0.48;
      ring = 1.0 - smooth01(R * (1.0 - 0.25 * u_scope), R * (1.05 - 0.2 * u_scope), length(at - u_full * 0.5)) * 0.97;
    }
    o = vec3(v * 90.0, 40.0 + v * 215.0, v * 70.0) * ring;
  } else { // solarise: the tones above the middle folded back down
    vec3 v = c / 255.0;
    o = vec3(v.r < 0.5 ? v.r * 2.0 : (1.0 - v.r) * 2.0, v.g < 0.5 ? v.g * 2.0 : (1.0 - v.g) * 2.0, v.b < 0.5 ? v.b * 2.0 : (1.0 - v.b) * 2.0) * 255.0;
  }
  o_col = vec4(roundEven(clamp(c + (o - c) * u_amount, 0.0, 255.0)) / 255.0, 1.0);
}`;

// X-ray, drawn pixel by pixel of the full render (a draft averages them): the negative in a cold cyan, its edges (the
// light against a box blur of it) glowing. The blur runs along the rows in ROWS and down the columns here, so its
// only rounding is the rows' (on a device with no float targets, bytes): his blur was in floats, and the edges
// multiply its error by nine.
const XRAY = `
uniform sampler2D u_pic;
uniform sampler2D u_rows;
uniform vec2 u_full;
uniform int u_r;
uniform float u_amount;
vec3 xray(vec2 at) {
  ivec2 p = ivec2(at), last = textureSize(u_rows, 0) - 1;
  vec3 c = texelFetch(u_pic, p, 0).rgb * 255.0;
  float l = dot(c, LUMA) / 255.0, b = 0.0;
  for (int t = -u_r; t <= u_r; t++) b += texelFetch(u_rows, ivec2(p.x, clamp(p.y + t, 0, last.y)), 0).r;
  float e = min(1.0, abs(l - b / float(2 * u_r + 1)) * 9.0);
  vec3 o = vec3((1.0 - l) * 0.55 + e * 0.6, (1.0 - l) * 0.88 + e * 0.8, (1.0 - l) + e * 0.9) * 255.0;
  return roundEven(clamp(c + (o - c) * u_amount, 0.0, 255.0)) / 255.0;
}
${averagedMain("xray")}`;

const ROWS = `
uniform sampler2D u_pic;
uniform int u_r;
void main() {
  ivec2 p = ivec2(gl_FragCoord.xy), last = textureSize(u_pic, 0) - 1;
  float sum = 0.0;
  for (int t = -u_r; t <= u_r; t++) sum += dot(texelFetch(u_pic, ivec2(clamp(p.x + t, 0, last.x), p.y), 0).rgb, LUMA);
  o_col = vec4(sum / float(2 * u_r + 1), 0.0, 0.0, 1.0);
}`;

const MODES: Readonly<Record<string, number>> = { aero: 0, night: 1, xray: 2, solar: 3 };
const NO_PAPER = rgbOf(OWN_PAPER);

const infrared: Effect = {
  shaders: [INFRARED, XRAY, ROWS, ...TONED_SHADERS],
  render(gpu, input) {
    const { values } = input, mode = MODES[choice(values, "mode")] ?? 0, amount = num(values, "amount");
    const out = gpu.target(input.size.width, input.size.height), full = [input.full.width, input.full.height];
    if (mode === 2) { // laid out on the full render: the light's blur is a box about a 400th of its height across
      const pic = tonedPicture(gpu, input, input.full.width, input.full.height), r = Math.max(1, Math.round(input.full.height / 400));
      const rows = gpu.target(input.full.width, input.full.height, gpu.floatOne);
      gpu.draw(ROWS, rows, { u_pic: pic, u_r: r });
      gpu.draw(XRAY, out, { u_pic: pic, u_rows: rows, u_full: full, u_r: r, u_amount: amount });
      gpu.release(pic, rows);
      return out;
    }
    const pic = tonedPicture(gpu, input);
    gpu.draw(INFRARED, out, { u_pic: pic, u_full: full, u_mode: mode, u_amount: amount, u_hue: num(values, "hue"), u_scope: num(values, "scope") });
    gpu.release(pic);
    // night vision glows, as his bloom over it (the tone pass's Glow, at a third of Strength)
    return mode === 1 && amount > 0 ? post(gpu, out, { glow: 0.35 * amount, chroma: 0, vignette: 0, grain: 0 }, NO_PAPER, input.seed, false) : out;
  },
};

export default infrared;
