import { type Effect, type EffectInput, num } from "../engine/effect";
import type { Gpu, Surface } from "../engine/gpu/gpu";
import { TONED_SHADERS, tonedPicture } from "../engine/helpers/toned";

// Compound eye: the picture seen through a honeycomb of glass lenses in a frame, a little in perspective (Tilt: the
// lenses grow toward the lower right). Each lens's foot is a hexagon with softened corners (a 16-norm of the three
// hex axes, so the dome over it is smooth). A lens shows the picture as a convex lens would: what lies under it,
// pushed out toward its rim by the slope (Bend) so the edge fish-eyes, red and blue parting a little there
// (Rainbow); Copy draws each lens's view toward the frame's middle and shrinks it, until at 1 the whole picture sits
// in every lens. The dome darkens toward its rim and catches a soft light from the upper left (Shine).
// Ported from his `drawDome` (effects.js at dd71277), renamed: it opens with Copy at 0, the picture seen once.

const DOME = `
uniform sampler2D u_pic;
uniform vec2 u_full;
uniform float u_tilt;
uniform float u_Rc;
uniform float u_inner;
uniform float u_copy;
uniform float u_bend;
uniform float u_sp;
uniform float u_shine;
uniform float u_aa;
uniform vec3 u_paper;
uniform vec3 u_key;
float p16(float p) { float a = p * p; a *= a; a *= a; return a * a; }
vec3 pic(vec2 X) { return textureLod(u_pic, (X + 0.5) / u_full, 0.0).rgb * 255.0; } // X in pixels, centres at whole numbers
float jsRound(float v) { return floor(v + 0.5); }
void main() {
  vec2 X = gl_FragCoord.xy * u_full / u_size, i = X - 0.5, o = u_full * 0.5;
  // the grid's own plane, seen in perspective, and the pointy-top hex cell it falls in (axial coordinates, cube-rounded)
  float w = 1.0 + u_tilt * (0.9 * i.x / u_full.x + 0.5 * i.y / u_full.y);
  vec2 p = (X - o) / w;
  float ap = u_Rc * 0.8660254, S3 = 1.7320508075688772;
  float qf = (S3 / 3.0 * p.x - p.y / 3.0) / u_Rc, rf = (2.0 / 3.0 * p.y) / u_Rc, sf = -qf - rf;
  float q = jsRound(qf), r = jsRound(rf), s = jsRound(sf), dq = abs(q - qf), dr = abs(r - rf), ds = abs(s - sf);
  if (dq > dr && dq > ds) q = -r - s;
  else if (dr > ds) r = -q - s;
  vec2 v = vec2(p.x - u_Rc * S3 * (q + r / 2.0), p.y - u_Rc * 1.5 * r) / ap;
  float p1 = v.x, p2 = 0.5 * v.x + 0.8660254 * v.y, p3 = -0.5 * v.x + 0.8660254 * v.y;
  float c1 = p16(p1), c2 = p16(p2), c3 = p16(p3);
  float rho = sqrt(sqrt(sqrt(sqrt(c1 + c2 + c3)))), rn = rho / u_inner, apx = ap * w, aaR = u_aa / (apx * u_inner);
  if (rn >= 1.0 + aaR * 0.5) { o_col = vec4(u_paper / 255.0, 1.0); return; }
  // a flat-topped dome, h = sqrt(1 - rho^4); the way down its slope from d rho / d v (p^15 = p^16 / p)
  float rr = min(rn, 1.0), r2 = rr * rr, z = sqrt(1.0 - r2 * r2);
  float e1 = p1 != 0.0 ? c1 / p1 : 0.0, e2 = p2 != 0.0 ? c2 / p2 : 0.0, e3 = p3 != 0.0 ? c3 / p3 : 0.0;
  vec2 g = vec2(e1 + (e2 - e3) * 0.5, (e2 + e3) * 0.8660254);
  float gl = length(g), sl = r2 * rr * 0.7 / max(z, 0.12), nz = 1.0 / sqrt(1.0 + sl * sl);
  g = g / (gl > 0.0 ? gl : 1.0) * sl * nz;
  // the lens's view: round its own centre, drawn toward the frame's middle by Copy, pushed outward by the slope
  float M = 1.0 + u_copy * max(0.0, u_full.y * 0.5 / apx - 1.0), u1 = 1.0 - z;
  float f = M * (1.0 - 0.2 * u_bend + u_bend * 1.4 * u1 * sqrt(u1) * 1.5), e = u_sp * u1;
  vec2 cc = X - v * apx, b = cc + (o - cc) * u_copy - 0.5, wv = v * apx * f;
  vec3 c = vec3(pic(b + wv * (1.0 + e)).r, pic(b + wv).g, pic(b + wv * (1.0 - e)).b);
  float nk = max(0.0, dot(vec3(g, nz), u_key)), n2 = nk * nk, n4 = n2 * n2, n8 = n4 * n4, n32 = n8 * n8 * n8 * n8;
  float lit = 255.0 * u_shine * (n32 * 0.7 + n4 * 0.05), amb = 0.68 + 0.32 * nz * nz, a = clamp(0.5 + (1.0 - rn) / aaR, 0.0, 1.0);
  o_col = vec4(clamp(u_paper + (c * amb + lit - u_paper) * a, 0.0, 255.0) / 255.0, 1.0);
}`;

/** The key light's half vector: up and to the left, the eye straight on. */
const KEY = (() => {
  const v = [-0.4, -0.55, 1.73], l = Math.hypot(...v);
  return v.map((c) => c / l);
})();

function render(gpu: Gpu, input: EffectInput): Surface {
  const { width: W, height: H } = input.full, { values } = input, tilt = num(values, "tilt");
  const pic = tonedPicture(gpu, input);
  const out = gpu.target(input.size.width, input.size.height);
  gpu.draw(DOME, out, {
    u_pic: pic,
    u_full: [W, H],
    u_tilt: tilt,
    u_Rc: H / (1.5 * num(values, "cells")) / (1 + tilt * 0.45),
    u_inner: 1 - 0.4 * num(values, "gap"),
    u_copy: num(values, "copy"),
    u_bend: num(values, "bend"),
    u_sp: num(values, "disperse") * 0.07,
    u_shine: num(values, "shine"),
    u_aa: Math.max(0.8, H / 1300),
    u_paper: input.colours.paper,
    u_key: KEY,
  });
  gpu.release(pic);
  return out;
}

const dome: Effect = { shaders: [...TONED_SHADERS, DOME], render };

export default dome;
