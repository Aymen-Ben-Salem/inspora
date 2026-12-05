import type { EffectModule } from "./types";

// Glass: the picture seen through something clear that bends it. All work on linear light, before the tone pass.
// Rewritten from Marko's Backgrounds (dd71277) after the origin check in ticket 04: general techniques (refraction
// through a height or distance field, Voronoi cells, Wyvill blobs, a rounded-box distance), no copied code.

export const drops: EffectModule = {
  id: "drops",
  name: "Drops",
  group: "Glass",
  stage: "linear",
  a: { label: "Size", value: 0.5 },
  b: { label: "Rainbow", value: 0.5 },
  modes: [
    { label: "Shape", options: ["Drops", "Pebble", "Field"] },
    { label: "Surface", options: ["Clear", "Frost"] },
  ],
  blur: { threshold: 0, radius: [0.5, 0.85] },
  // Clear liquid glass that drifts, necks and merges like mercury, and splits again. The drops are Wyvill blobs
  // (a compact falloff, so a field of many has no seams at cell edges) summed into one surface.
  glsl: /* glsl */ `
void blob(vec2 p, vec2 c, float R, inout float f, inout vec2 g) {
  vec2 d = p - c;
  float Rm = 2. * R, q = 1. - dot(d, d) / (Rm * Rm);
  if (q <= 0.) return;
  f += q * q * q;
  g += 3. * q * q * (-2. * d / (Rm * Rm));
}

vec3 fx(vec2 uv) {
  float A = aspect();
  vec2 p = (uv - .5) * vec2(A, 1.), F = focus();
  float f = 0., R = mix(.07, .15, uA);
  vec2 g = vec2(0.);
  if (uModes.x > 1.5) { // a field of small drops, one per cell
    float S = R * 2.2;
    vec2 id0 = floor(p / S);
    for (int j = -1; j <= 1; j++) for (int i = -1; i <= 1; i++) {
      vec2 id = id0 + vec2(i, j), h = hash22(id + 3.1);
      vec2 c = (id + .5 + (h - .5) * .5) * S
        + S * .22 * vec2(cos(uPhase * (1. + floor(h.x * 2.)) + h.y * TAU), sin(uPhase * (1. + floor(h.y * 2.)) + h.x * TAU));
      blob(p, c, S * (.2 + .16 * h.x), f, g);
    }
  } else if (uModes.x > .5) { // one big pebble rolling slowly round the centre
    blob(p, F + vec2(.12 * cos(uPhase), .08 * sin(2. * uPhase)), R * 2.1, f, g);
    blob(p, F + vec2(.16 * cos(uPhase + 2.2), .1 * sin(uPhase + 2.2)), R * 1.1, f, g);
  } else {
    for (int i = 0; i < 6; i++) {
      float fi = float(i), k1 = 1. + mod(fi, 2.), k2 = 1. + mod(fi + 1., 3.);
      vec2 home = F * .4 + vec2(A * .3 * cos(fi * 2.4 + .6), .26 * sin(fi * 1.9 + 1.));
      vec2 c = home + vec2(A * .13 * cos(k1 * uPhase + fi * 1.7), .12 * sin(k2 * uPhase + fi * 2.9));
      blob(p, c, R * (.65 + .55 * hash12(vec2(fi, 4.2))), f, g);
    }
  }
  float steep = max(length(g), 1e-4), sd = (.3 - f) / steep; // signed distance to the surface, inside < 0
  vec3 behind = source(uv);
  behind *= 1. - .22 * exp(-max(sd - .006, 0.) * 40.) * smoothstep(-.002, .004, sd); // a soft contact shadow
  if (sd > .02) return behind;
  vec2 n = -g / steep; // outward
  float bevel = mix(.03, .07, uA), e = clamp(-sd / bevel, 0., 1.), bend = pow(1. - e, 2.5);
  vec2 offset = -n * bend * .075 - (p - F) * .03 * e; // the rim bends hardest; the middle magnifies a little
  vec2 split = n * bend * mix(0., .014, uB);
  vec2 q = (p + offset) / vec2(A, 1.) + .5, cq = split / vec2(A, 1.);
  vec3 c = vec3(source(q + cq).r, source(q).g, source(q - cq).b);
  if (uModes.y > .5) c = mix(vec3(blurred(q + cq).r, blurred(q).g, blurred(q - cq).b), vec3(1.), .14) + .04; // frosted: soft and milky
  c = c * 1.03 + .03;
  c += pow(1. - e, 7.) * .55 * (.25 + luma(c)); // a bright rim, as glass catches light at a grazing angle
  vec2 L = normalize(vec2(-.55, .83));
  c += pow(max(dot(n, L), 0.), 18.) * smoothstep(.05, .5, 1. - e) * .9; // the glint on the lit shoulder
  c += pow(max(dot(-n, L), 0.), 10.) * smoothstep(0., .4, 1. - e) * .12 * (.4 + luma(c)); // light through the far side
  float aa = 1.3 / uRes.y;
  return mix(behind, c, smoothstep(aa, -aa, sd));
}`,
};

export const rain: EffectModule = {
  id: "rain",
  name: "Rain",
  group: "Glass",
  stage: "linear",
  a: { label: "Drops", value: 0.45 },
  b: { label: "Fog", value: 0.8 },
  modes: [{ label: "Weather", options: ["Rain", "Drizzle", "Breath"] }],
  blur: { threshold: 0, radius: [0.55, 0.9] },
  // The picture through a window on a wet day: two layers of drops slide down in fits, each leaving a trail of
  // droplets, still droplets come and go, and the glass between them is fogged. Each drop is a small lens
  // that shows the picture upside down. Layered drop grids are the usual way to draw rain on glass; this one is
  // its own (checked against BigWings' Heartfelt in ticket 04: no shared code).
  glsl: /* glsl */ `
// One layer of sliding drops: the refraction normal (xy) and how wet this point is (z).
vec3 slide(vec2 g, float seed, float speed) {
  vec2 cs = vec2(1., 2.5), id = floor(g / cs), l = fract(g / cs) - .5, h = hash22(id + seed);
  float t = fract(uPhase / TAU * speed + h.x), fade = smoothstep(0., .15, t) * smoothstep(1., .8, t);
  float y = .42 - .84 * (t + .12 * sin(t * 9. + h.y * 6.) * t); // falls in fits, as real drops do
  float x = (h.y - .5) * .55 + .05 * sin(t * 14. + h.x * 6.);
  vec2 q = (l - vec2(x, y)) * cs;
  q.y *= mix(1., .75, step(0., q.y)); // a drop is rounder below
  float r = .2 + .08 * h.y, m = smoothstep(r, r * .7, length(q)) * fade;
  vec2 n = q / r * m;
  // the trail: a column of tiny droplets left above it
  float above = l.y - y;
  vec2 tq = vec2((l.x - x) * cs.x, (fract(l.y * 9.) - .5) / 9. * cs.y);
  float trail = smoothstep(.07, .035, length(tq)) * step(0., above) * exp(-above * 2.5) * fade * .9;
  return vec3(n + tq * 6. * trail, max(m, trail));
}

vec3 fx(vec2 uv) {
  float A = aspect();
  vec2 p = (uv - .5) * vec2(A, 1.);
  bool drizzle = uModes.x > .5 && uModes.x < 1.5;
  float sc = mix(3., 7.5, uA) * (drizzle ? 1.7 : 1.), speed = drizzle ? 1. : 2.;
  vec3 d1 = slide(p * sc, 1.3, speed), d2 = slide(p * sc * 1.6 + 7.1, 4.7, speed);
  // still droplets that come and go
  vec2 sg = p * sc * 4.5, sl = fract(sg) - .5, sh = hash22(floor(sg));
  float sm = smoothstep(.22 * sh.y, .12 * sh.y, length(sl - (sh - .5) * .5)) * step(.55, sh.y) * sin(3.14159265 * fract(uPhase / TAU + sh.x));
  vec2 n = d1.xy + d2.xy * .7 + sl * sm * 1.5;
  float wet = clamp(max(max(d1.z, d2.z), sm), 0., 1.);
  float fog = uB;
  if (uModes.x > 1.5) fog = max(fog, .9) * smoothstep(.16, .4, length(p - focus())); // breath: misted over, wiped clear round the centre
  vec3 back = mix(source(uv), blurred(uv), fog) * (1. - .12 * fog) + .03 * fog;
  vec3 drop = source(uv - n * .06 / vec2(A, 1.)) * 1.12 + pow(max(dot(normalize(vec3(n, .8)), normalize(vec3(-.5, .6, .7))), 0.), 24.) * .55;
  drop *= 1. - .25 * smoothstep(.6, 1., length(n)); // a dark rim where the drop turns away
  return mix(back, drop, wet);
}`,
};

export const shatter: EffectModule = {
  id: "shatter",
  name: "Shatter",
  group: "Glass",
  stage: "linear",
  a: { label: "Cracks", value: 0.45 },
  b: { label: "Shift", value: 0.5 },
  modes: [{ label: "Break", options: ["Impact", "Pane"] }],
  // A pane cracked by one blow at the centre (long radial cracks joined by broken rings), or crazed all over
  // (Voronoi cells). The shards breathe a little and a glint runs along the cracks once a loop.
  glsl: /* glsl */ `
// Voronoi: the cell w falls in, and its distances to the nearest and second-nearest points.
void cells(vec2 w, out vec2 nearest, out float f1, out float f2) {
  vec2 i0 = floor(w);
  f1 = 9.; f2 = 9.; nearest = i0;
  for (int j = -1; j <= 1; j++) for (int i = -1; i <= 1; i++) {
    vec2 id = i0 + vec2(i, j), pt = id + .05 + .9 * hash22(id + 11.3);
    float d = length(w - pt);
    if (d < f1) { f2 = f1; f1 = d; nearest = id; } else if (d < f2) f2 = d;
  }
}

vec3 fx(vec2 uv) {
  float A = aspect();
  vec2 p = (uv - .5) * vec2(A, 1.), d = p - focus();
  float r = max(length(d), 1e-4), a = atan(d.y, d.x), px = hairline(), edge; // edge: hairlines to the nearest crack
  vec2 shard;
  if (uModes.x > .5) {
    float f1, f2;
    cells(p * mix(4., 11., uA), shard, f1, f2);
    float e = f2 - f1;
    edge = e / max(fwidth(e), 1e-4) / (px * uRes.y);
  } else {
    float NX = floor(mix(8., 18., uA));
    float x = (a / TAU + .5) * NX + .35 * noise(d / r * 2.3 + r * 3.);
    float ia = floor(x), xa = fract(x);
    float da = min(xa, 1. - xa) * TAU / NX * r / px; // to the nearest radial crack
    float K = mix(2.2, 3.6, uA), y = log(r + .02) * K + hash12(vec2(mod(ia, NX), 1.7)) * 1.3; // rings jump at each radial crack
    float ir = floor(y), yr = fract(y);
    float dr = min(yr, 1. - yr) / K * (r + .02) / px;
    if (hash12(vec2(mod(ia, NX), ir + 4.)) < .35) dr = 1e4; // not every segment broke across
    edge = min(da, dr) * (1. + 3. * smoothstep(.06, 0., r));
    shard = vec2(mod(ia, NX), ir);
  }
  float h = hash12(shard + 2.7);
  vec2 o = (hash22(shard + 5.1) - .5) * uB * .06 * (.6 + .4 * sin(uPhase + TAU * h));
  vec3 c = source(uv + o / vec2(A, 1.)) * (.9 + .2 * h);
  float crack = 1. - smoothstep(.3, 1.5, edge), near = exp(-edge * .3);
  // the glint crosses the frame once a loop, from beyond one corner to beyond the other, so it is off the frame
  // at the loop's seam whatever the frame's shape
  vec2 bd = normalize(vec2(.8, .6));
  float reach = .5 * (A * bd.x + bd.y) + .5;
  float band = exp(-pow((dot(p, bd) - mix(-reach, reach, fract(uPhase / TAU))) * 5., 2.));
  vec3 rainbow = .5 + .5 * cos(TAU * (h * 2. + dot(p, bd) * 1.5 + vec3(0., .33, .67)));
  c = mix(c, c * .55, exp(-edge * .1) * .25);
  c += (crack * .8 + near * .3) * (.35 + band * 1.8) * mix(vec3(1.), rainbow, .6) * (.35 + luma(c));
  return c + (uModes.x < .5 ? exp(-r * 45.) * .35 : 0.);
}`,
};

export const blocks: EffectModule = {
  id: "blocks",
  name: "Blocks",
  group: "Glass",
  stage: "linear",
  a: { label: "Size", value: 0.4 },
  b: { label: "Wave", value: 0.5 },
  modes: [{ label: "Glass", options: ["Block", "Pebbled"] }],
  // A wall of glass bricks, each a pillowed lens showing its own small, flipped view; a tilt rolls through the
  // wall from the centre.
  glsl: /* glsl */ `
vec3 fx(vec2 uv) {
  float A = aspect();
  vec2 p = (uv - .5) * vec2(A, 1.), F = focus();
  float S = mix(.06, .2, uA);
  vec2 id = floor(p / S), l = fract(p / S) - .5, ctr = (id + .5) * S;
  vec2 bump = l * pow(abs(l) * 2., vec2(4.)); // flat in the middle, rounded at the edges
  if (uModes.x > .5) bump += vec2(noise(p / S * 3.1), noise(p / S * 3.1 + 9.)) * .12;
  vec2 to = ctr - F;
  float dist = length(to);
  vec2 tilt = .35 * uB * sin(uPhase - dist * 9.) * to / max(dist, 1e-3);
  vec2 o = (-bump * 2.2 - l * .9 + tilt * .3) * S;
  vec2 q = (ctr + l * S * .6 + o) / vec2(A, 1.) + .5, split = (bump + tilt * .2) * S * .06 / vec2(A, 1.);
  vec3 c = vec3(source(q + split).r, source(q).g, source(q - split).b);
  vec3 n = normalize(vec3(bump * 2. + tilt * .5, 1.));
  c += pow(max(dot(n, normalize(vec3(-.5, .6, .65))), 0.), 24.) * .35 + .03;
  float px = hairline() / S, gap = .5 - max(abs(l.x), abs(l.y));
  return c * mix(mix(.55, .82, paperGround()), 1., smoothstep(px * .5, px * 2., gap)); // the grout
}`,
};

export const reeds: EffectModule = {
  id: "reeds",
  name: "Reeds",
  group: "Glass",
  stage: "linear",
  a: { label: "Width", value: 0.35 },
  b: { label: "Bend", value: 0.5 },
  modes: [{ label: "Shape", options: ["Vertical", "Horizontal", "Ring"] }],
  // Reeded glass: parallel half-round ribs (or rings round the centre), each showing a narrow, mirrored strip of
  // what is behind, its colours a little apart.
  glsl: /* glsl */ `
vec3 fx(vec2 uv) {
  float A = aspect(), W = mix(.014, .08, uA), bend = mix(.6, 2.6, uB);
  vec2 p = (uv - .5) * vec2(A, 1.), ctr = focus();
  float r = length(p - ctr), ang = atan(p.y - ctr.y, p.x - ctr.x);
  float x = uModes.x < .5 ? p.x : uModes.x < 1.5 ? p.y : r; // across the reeds
  float id = floor(x / W), l = fract(x / W) - .5;
  vec3 c;
  for (int ch = 0; ch < 3; ch++) { // each channel bends a little differently
    float xk = (id + .5) * W - l * W * bend * (1.05 - .05 * float(ch));
    vec2 q = uModes.x < .5 ? vec2(xk, p.y) : uModes.x < 1.5 ? vec2(p.x, xk) : ctr + max(xk, 0.) * vec2(cos(ang), sin(ang));
    c[ch] = source(q / vec2(A, 1.) + .5)[ch];
  }
  float s = l * 2.;
  c *= .84 + .22 * smoothstep(-1., .7, s);
  c += .14 * exp(-pow((s - .6) * 5., 2.)) * (.35 + luma(c));
  float px = 2. / W * hairline();
  return c * (1. - .35 * smoothstep(1. - px * 2.5, 1., abs(s)));
}`,
};

export const card: EffectModule = {
  id: "card",
  name: "Glass card",
  group: "Glass",
  stage: "linear",
  a: { label: "Size", value: 0.5 },
  b: { label: "Frost", value: 0.6 },
  modes: [{ label: "Shape", options: ["Card", "Pill", "Circle"] }],
  blur: { threshold: 0, radius: [0.82, 0.82] },
  // A slab of frosted glass over the middle of the picture: it magnifies a little, bends hardest at its rim, splits
  // colours there, and casts a soft shadow.
  glsl: /* glsl */ `
// The distance to a rounded box (the standard formula).
float roundedBox(vec2 p, vec2 b, float r) { vec2 q = abs(p) - b + r; return length(max(q, 0.)) + min(max(q.x, q.y), 0.) - r; }

vec3 fx(vec2 uv) {
  float A = aspect();
  vec2 p = (uv - .5) * vec2(A, 1.);
  float s = mix(.24, .42, uA);
  vec2 hb = uModes.x < .5 ? vec2(min(s * 1.5, .44 * A), s) : uModes.x < 1.5 ? vec2(min(s * 1.9, .46 * A), s * .5) : vec2(min(s, .46 * A));
  float R = uModes.x < .5 ? .05 + .03 * uA : min(hb.x, hb.y);
  float d = roundedBox(p, hb, R);
  vec2 e = vec2(.0015, 0.);
  vec2 g = normalize(vec2(roundedBox(p + e.xy, hb, R) - roundedBox(p - e.xy, hb, R), roundedBox(p + e.yx, hb, R) - roundedBox(p - e.yx, hb, R)) + 1e-7);
  vec3 behind = source(uv);
  behind *= 1. - .2 * exp(-max(roundedBox(p + vec2(0., .03), hb, R), 0.) * 18.) * smoothstep(-.004, .01, d); // its shadow
  float edge = 1. - clamp(-d / .07, 0., 1.), bend = edge * edge * edge;
  vec2 q = (p * .94 - g * bend * .08) / vec2(A, 1.) + .5, split = g * bend * .007 / vec2(A, 1.);
  vec3 sharp = vec3(source(q + split).r, source(q).g, source(q - split).b);
  vec3 soft = vec3(blurred(q + split).r, blurred(q).g, blurred(q - split).b);
  vec3 c = mix(mix(sharp, soft, uB), vec3(1.), .05 + .1 * uB);
  float lit = max(dot(g, normalize(vec2(-.6, .8))), 0.), inside = min(d, 0.);
  c += exp(inside / .003) * (.6 * lit + .14) + exp(inside / .025) * lit * .12;
  float aa = 1.2 / uRes.y;
  return mix(behind, c, smoothstep(aa, -aa, d));
}`,
};

export const ripple: EffectModule = {
  id: "ripple",
  name: "Ripple",
  group: "Glass",
  stage: "linear",
  a: { label: "Size", value: 0.5 },
  b: { label: "Depth", value: 0.5 },
  modes: [],
  // Rings spreading from the centre as on still water, three a loop, the picture bending and catching light on
  // each crest.
  glsl: /* glsl */ `
vec3 fx(vec2 uv) {
  float A = aspect();
  vec2 d = (uv - .5 - uFocus * .5) * vec2(A, 1.);
  float r = length(d), ph = r * mix(90., 22., uA) - uPhase * 3.;
  float amp = mix(.002, .016, uB) * exp(-r * 1.4) * smoothstep(0., .03, r);
  vec3 c = source(uv + d / max(r, 1e-4) * cos(ph) * amp / vec2(A, 1.));
  return c + pow(max(cos(ph - .8), 0.), 12.) * .22 * min(amp * 120., 1.) * (.3 + luma(c));
}`,
};
