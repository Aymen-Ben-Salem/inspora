import type { LookId } from "../looks/types";
import type { BackgroundDesign } from "../renderer/design";

// A still of a design in CSS gradients: the whole of the CSS export, and what exported code and the stage show under
// the canvas while its shaders link, and instead of it where WebGL2 is missing. Each look gets its own recipe for
// its form (a sphere, a ring, flames from the bottom edge, rays from a point, light through a blind…) in the
// design's colours, around its centre, turned over as its mirror turns the picture. Effects aren't drawn. Only
// gradients old browsers know (no color-mix), since a browser without WebGL2 may be an old one.

export type StillDesign = Pick<BackgroundDesign, "look" | "colours" | "centre" | "mirror" | "size" | "warp" | "seed" | "extra">;

type Rgb = readonly [number, number, number];

function rgbOf(hex: string): Rgb {
  const h = hex.replace("#", "");
  const full = h.length === 3 ? [...h].map((ch) => ch + ch).join("") : h.padEnd(6, "0").slice(0, 6);
  const n = Number.parseInt(full, 16);
  return Number.isFinite(n) ? [(n >> 16) & 255, (n >> 8) & 255, n & 255] : [242, 242, 242];
}

const r1 = (v: number) => Math.round(v * 10) / 10;
const r3 = (v: number) => Math.round(v * 1000) / 1000;
const clamp01 = (v: number) => Math.max(0, Math.min(1, v));

/** A small seeded generator, so a seed's arrangement is the same every time. */
function random(seed: number): () => number {
  let a = (Math.imul(seed + 1, 0x9e3779b1) ^ 0x5bd1e995) >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** What a recipe draws with: the design's colours and where things go. */
type Kit = {
  /** Colour i (the last one past the end), as written. */
  c: (i: number) => string;
  /** Colour i at an opacity. */
  a: (i: number, alpha: number) => string;
  /** How many colours. */
  n: number;
  /** A point in the look's own frame, in % from the top left, turned over as the mirror turns the picture. */
  at: (x: number, y: number) => string;
  /** x or y alone, turned over likewise. */
  x: (x: number) => number;
  y: (y: number) => number;
  /** An angle in degrees, turned over likewise (for linear gradients). */
  turn: (deg: number) => number;
  /** The centre on the screen, in % (it shows where it is, mirrored or not). */
  cx: number;
  cy: number;
  /** A point dx, dy (in % of the frame) from the centre, the offset turned over as the mirror turns the picture. */
  near: (dx: number, dy: number) => string;
  /**
   * A layer twice the frame's size whose middle sits on the centre: a `circle closest-side` gradient in it measures
   * from the centre in shares of the frame's shorter side (the shaders' unit), and an ellipse's % sizes are halves
   * of the frame's.
   */
  centred: (image: string) => string;
  size: number;
  warp: number;
  extra: number;
  rand: () => number;
};

function kit(design: StillDesign): Kit {
  const colours = design.colours.length ? design.colours : ["#f2f2f2"];
  const rgbs = colours.map(rgbOf);
  const pick = (i: number) => Math.max(0, Math.min(colours.length - 1, i));
  const [mx, my] = [Boolean(design.mirror?.[0]), Boolean(design.mirror?.[1])];
  const x = (v: number) => (mx ? 100 - v : v);
  const y = (v: number) => (my ? 100 - v : v);
  const cx = 50 + Math.max(-1, Math.min(1, design.centre[0])) * 50;
  const cy = 50 + Math.max(-1, Math.min(1, design.centre[1])) * 50;
  return {
    c: (i) => colours[pick(i)],
    a: (i, alpha) => {
      const [r, g, b] = rgbs[pick(i)];
      return `rgba(${r},${g},${b},${r3(clamp01(alpha))})`;
    },
    n: colours.length,
    at: (px, py) => `${r1(x(px))}% ${r1(y(py))}%`,
    x,
    y,
    turn: (deg) => {
      // a linear gradient's angle runs clockwise from "to top"; turning the picture over reflects its direction
      let d = deg;
      if (mx) d = -d;
      if (my) d = 180 - d;
      return ((Math.round(d) % 360) + 360) % 360;
    },
    cx,
    cy,
    near: (dx, dy) => `${r1(cx + (mx ? -dx : dx))}% ${r1(cy + (my ? -dy : dy))}%`,
    // a layer twice the frame's size, placed so its middle is on the centre
    centred: (image) => `${image} ${r1(100 - cx)}% ${r1(100 - cy)}% / 200% 200% no-repeat`,
    size: Math.max(0.5, Math.min(2, design.size || 1)),
    warp: clamp01(design.warp),
    extra: clamp01(design.extra),
    rand: random(Math.round(design.seed) || 0),
  };
}

/** A soft glow: an ellipse w% × h% of the frame at (x, y) in the look's frame, fading out. */
const glow = (k: Kit, x: number, y: number, w: number, h: number, colour: string, from = 0) =>
  `radial-gradient(${r1(w)}% ${r1(h)}% at ${k.at(x, y)}, ${colour} ${from}%, transparent 100%)`;

/** Layers, top first; the last is the ground under them. */
type Recipe = (k: Kit) => string[];

// Light looks: pale grounds with light and soft colour on them.
const LIGHT: Partial<Record<LookId, Recipe>> = {
  folio: (k) => [
    `linear-gradient(${k.turn(102)}deg, ${k.c(0)} 28%, ${k.c(1)} 44%, ${k.c(3)} 56%, ${k.c(2)} 100%)`,
  ],
  wash: (k) => [
    glow(k, 20, 30, 17, 27, k.a(1, 0.8), 62),
    glow(k, 40, 68, 15, 25, k.a(2, 0.78), 62),
    glow(k, 76, 42, 13, 21, k.a(3, 0.85), 62),
    `linear-gradient(${k.c(0)}, ${k.c(0)})`,
  ],
  frost: (k) => [
    glow(k, 22, 62, 22, 34, k.a(1, 0.85)),
    glow(k, 60, 58, 18, 28, k.a(2, 0.85)),
    glow(k, 48, 20, 20, 30, k.a(3, 0.9)),
    `repeating-linear-gradient(90deg, rgba(255,255,255,0) 0 3px, rgba(255,255,255,0.18) 3px 4px)`,
    `linear-gradient(${k.c(0)}, ${k.c(0)})`,
  ],
  beam: (k) => {
    // the shader's beam runs at mix(-1.25, 1.25, Angle) radians from the horizontal, y up
    const deg = k.turn(180 - (-1.25 + 2.5 * k.extra) * (180 / Math.PI));
    return [
      `linear-gradient(${deg}deg, transparent 38%, ${k.a(3, 0.55)} 46%, rgba(255,255,255,0.95) 50%, ${k.a(3, 0.55)} 54%, transparent 62%)`,
      `linear-gradient(${k.turn(180)}deg, ${k.c(1)}, ${k.c(0)})`,
    ];
  },
  dune: (k) => [
    // ridges curving over the frame, each lit on one side and shaded on the other
    `repeating-radial-gradient(150% 85% at ${k.at(30, 135)}, ${k.a(0, 0)} 0%, ${k.a(0, 0.55)} 7%, ${k.a(3, 0.9)} 7.5%, ${k.a(2, 0)} 11%)`,
    `linear-gradient(${k.turn(180)}deg, ${k.c(3)}, ${k.c(1)})`,
  ],
  haze: (k) => [
    `linear-gradient(${k.turn(120)}deg, transparent 36%, ${k.a(0, 0.85)} 45%, transparent 54%)`,
    glow(k, 12, 18, 60, 70, k.a(1, 0.95)),
    glow(k, 95, 10, 50, 60, k.a(4, 0.95)),
    glow(k, 15, 90, 55, 60, k.a(2, 0.95)),
    glow(k, 85, 92, 60, 65, k.a(3, 0.95)),
    `linear-gradient(${k.c(0)}, ${k.c(0)})`,
  ],
  caustics: (k) => [
    `repeating-linear-gradient(${k.turn(33)}deg, transparent 0 5.5%, ${k.a(3, 0.45)} 6%, transparent 6.8%)`,
    `repeating-linear-gradient(${k.turn(-58)}deg, transparent 0 7%, ${k.a(3, 0.4)} 7.5%, transparent 8.4%)`,
    `repeating-linear-gradient(${k.turn(98)}deg, transparent 0 9%, ${k.a(4, 0.25)} 9.4%, transparent 10.2%)`,
    glow(k, 72, 80, 60, 60, k.a(2, 0.7)),
    `linear-gradient(${k.turn(160)}deg, ${k.c(1)}, ${k.c(0)})`,
  ],
  blinds: (k) => [
    // the ground covers the slats outside the patch of sun
    `radial-gradient(26% 34% at ${k.at(56, 48)}, transparent 35%, ${k.c(0)} 100%)`,
    `repeating-linear-gradient(${k.turn(155)}deg, ${k.a(3, 0)} 0 ${r1(2 + k.extra * 2)}%, ${k.a(3, 0.95)} ${r1(3 + k.extra * 2)}% ${r1(4.4 + k.extra * 3)}%)`,
    glow(k, 56, 48, 30, 40, k.a(1, 0.8)),
    `linear-gradient(${k.c(0)}, ${k.c(0)})`,
  ],
  mesh: (k) => [
    glow(k, 22, 24, 55, 60, k.a(1, 0.85)),
    glow(k, 80, 30, 50, 60, k.a(4, 0.8)),
    glow(k, 70, 82, 55, 60, k.a(2, 0.85)),
    glow(k, 20, 85, 50, 55, k.a(3, 0.8)),
    `linear-gradient(${k.c(0)}, ${k.c(0)})`,
  ],
};

// Glow looks: grounds of the first colour with light and form on them.
const GLOW: Partial<Record<LookId, Recipe>> = {
  silk: (k) => [
    glow(k, 70, 30, 30, 40, k.a(3, 0.55)),
    glow(k, 30, 75, 28, 36, k.a(4, 0.35)),
    `linear-gradient(${k.turn(130)}deg, ${k.c(0)}, ${k.c(1)} 25%, ${k.c(2)} 42%, ${k.c(1)} 58%, ${k.c(2)} 76%, ${k.c(0)})`,
  ],
  satin: (k) => [
    // one broad fold: dark in the troughs, a sheen along the ridge
    glow(k, 30, 34, 26, 22, k.a(4, 0.35 + 0.4 * k.extra)),
    `linear-gradient(${k.turn(118)}deg, ${k.c(1)} 0%, ${k.c(2)} 16%, ${k.c(3)} 28%, ${k.c(2)} 38%, ${k.c(1)} 50%, ${k.c(0)} 66%, ${k.c(1)} 84%, ${k.c(2)} 100%)`,
  ],
  aurora: (k) => [
    `linear-gradient(${k.turn(180)}deg, transparent 72%, ${k.c(0)} 82%)`,
    // curtains: the ground covers the rays above and below the band of light
    `linear-gradient(${k.turn(180)}deg, ${k.c(0)} 4%, transparent 22%, transparent 60%, ${k.a(0, 0.9)} 76%)`,
    `repeating-linear-gradient(${k.turn(90)}deg, ${k.a(3, 0)} 0, ${k.a(3, 0.45)} 0.8%, ${k.a(2, 0)} 2.2%, ${k.a(2, 0.3)} 3.1%, ${k.a(3, 0)} 4.4%)`,
    glow(k, 50, 48, 70, 34, k.a(2, 0.95)),
    `linear-gradient(${k.turn(180)}deg, ${k.c(0)}, ${k.c(1)} 70%, ${k.c(0)})`,
  ],
  orb: (k) => {
    const r = 30 * k.size;
    return [
      k.centred(`radial-gradient(circle closest-side, ${k.c(3)} 0, ${k.c(2)} ${r1(r * 0.6)}%, ${k.c(2)} ${r1(r * 0.92)}%, ${k.a(3, 0.95)} ${r1(r)}%, ${k.a(2, 0.35)} ${r1(r * 1.06)}%, ${k.a(2, 0.12)} ${r1(r * 1.6)}%, transparent ${r1(r * 2.4)}%)`),
      `linear-gradient(${k.turn(180)}deg, ${k.c(1)}, ${k.c(0)})`,
    ];
  },
  horizon: (k) => [
    `radial-gradient(95% 80% at ${k.at(50, 106)}, ${k.c(4)}, ${k.c(3)} 22%, ${k.c(2)} 45%, ${k.c(1)} 70%, transparent 100%)`,
    `linear-gradient(${k.c(0)}, ${k.c(0)})`,
  ],
  chrome: (k) => [
    glow(k, 30, 30, 22, 18, k.a(4, 0.9)),
    glow(k, 72, 66, 26, 20, k.a(3, 0.85)),
    `linear-gradient(${k.turn(155)}deg, ${k.c(2)}, ${k.c(0)} 22%, ${k.c(3)} 38%, ${k.c(1)} 52%, ${k.c(0)} 64%, ${k.c(3)} 80%, ${k.c(1)})`,
  ],
  ribbons: (k) => [
    `linear-gradient(${k.turn(172)}deg, transparent 49%, ${k.a(1, 0.95)} 51%, ${k.c(2)} 53.5%, ${k.c(1)} 56%, ${k.a(1, 0.6)} 58%, transparent 60%)`,
    `linear-gradient(${k.turn(180)}deg, ${k.c(0)}, ${k.c(0)})`,
  ],
  halo: (k) => {
    // Warp turns it from a card (0) to a circle (0.5) to a ring (1); Softness feathers its edge
    const soft = 1.02 + k.extra * 0.25;
    if (k.warp < 0.35) {
      const [w, h] = [r1(18.5 * k.size), r1(15 * k.size)];
      return [
        k.centred(`radial-gradient(${w}% ${h}% at 50% 50%, ${k.c(4)} 0, ${k.c(3)} 30%, ${k.c(2)} 62%, ${k.a(1, 0.85)} 84%, transparent ${r1(100 * soft)}%)`),
        `linear-gradient(${k.c(0)}, ${k.c(0)})`,
      ];
    }
    const r = 28 * k.size;
    if (k.warp > 0.65) {
      return [
        k.centred(`radial-gradient(circle closest-side, transparent ${r1(r * 0.6)}%, ${k.a(1, 0.8)} ${r1(r * 0.75)}%, ${k.c(3)} ${r1(r * 0.88)}%, ${k.a(1, 0.8)} ${r1(r)}%, transparent ${r1(r * soft * 1.1)}%)`),
        `linear-gradient(${k.c(0)}, ${k.c(0)})`,
      ];
    }
    return [
      k.centred(`radial-gradient(circle closest-side, ${k.c(4)} 0, ${k.c(3)} ${r1(r * 0.25)}%, ${k.c(2)} ${r1(r * 0.55)}%, ${k.a(1, 0.8)} ${r1(r * 0.8)}%, transparent ${r1(r * soft)}%)`),
      `linear-gradient(${k.c(0)}, ${k.c(0)})`,
    ];
  },
  ring: (k) => {
    const r = 28 * k.size;
    return [
      k.centred(`radial-gradient(circle closest-side, transparent ${r1(r * 0.86)}%, ${k.a(2, 0.55)} ${r1(r * 0.93)}%, ${k.c(4)} ${r1(r * 0.97)}%, ${k.c(3)} ${r1(r)}%, ${k.a(1, 0.7)} ${r1(r * 1.05)}%, ${k.a(1, 0.18)} ${r1(r * 1.25)}%, transparent ${r1(r * 1.6)}%)`),
      k.centred(`radial-gradient(circle closest-side, ${k.a(3, 0.12)} 0, transparent ${r1(r * 0.9)}%)`),
      `linear-gradient(${k.c(0)}, ${k.c(0)})`,
    ];
  },
  swirl: (k) => [
    k.centred(`radial-gradient(circle closest-side, ${k.c(0)} 0, ${k.a(0, 0.85)} 5%, transparent 20%, transparent 55%, ${k.a(0, 0.7)} 100%)`),
    `repeating-conic-gradient(from ${k.turn(10)}deg at ${r1(k.cx)}% ${r1(k.cy)}%, ${k.a(4, 0)} 0deg, ${k.a(4, 0.18)} 14deg, ${k.a(4, 0)} 40deg)`,
    `conic-gradient(from ${k.turn(20)}deg at ${r1(k.cx)}% ${r1(k.cy)}%, ${k.c(1)}, ${k.c(2)} 15%, ${k.c(3)} 28%, ${k.c(2)} 40%, ${k.c(1)} 52%, ${k.c(2)} 66%, ${k.c(3)} 80%, ${k.c(1)})`,
  ],
  flame: (k) => {
    const h = 16 + k.extra * 24;
    return [
      glow(k, 40, 104, 40, h * 0.6, k.a(5, 0.9)),
      glow(k, 20, 104, 18, h * 1.1, k.a(4, 0.95)),
      glow(k, 56, 104, 20, h * 1.3, k.a(4, 0.95)),
      glow(k, 84, 104, 16, h, k.a(4, 0.9)),
      glow(k, 50, 104, 70, h * 1.3, k.a(3, 0.8)),
      glow(k, 50, 104, 100, h * 1.8, k.a(2, 0.55)),
      `linear-gradient(${k.c(0)}, ${k.c(0)})`,
    ];
  },
  contours: (k) => {
    const w = r1(19 * k.size);
    const h = r1(12 * k.size);
    return [
      k.centred(`radial-gradient(${w}% ${h}% at 50% 52%, transparent 60%, ${k.c(0)} 100%)`),
      k.centred(`radial-gradient(${w}% ${h}% at 50% 52%, transparent 66%, ${k.a(4, 0.85)} 68.5%, transparent 71%)`),
      k.centred(`repeating-radial-gradient(${w}% ${h}% at 50% 52%, transparent 0 8.4%, ${k.a(3, 0.5)} 9.2%, transparent 10%)`),
      `linear-gradient(${k.c(0)}, ${k.c(0)})`,
    ];
  },
  liquid: (k) => [
    `linear-gradient(${k.turn(174)}deg, ${k.c(0)} 4%, ${k.c(2)} 14%, ${k.c(4)} 19%, ${k.c(3)} 23%, ${k.c(1)} 31%, ${k.c(0)} 38%, ${k.c(2)} 47%, ${k.c(3)} 53%, ${k.c(4)} 56%, ${k.c(2)} 61%, ${k.c(0)} 70%, ${k.c(1)} 79%, ${k.c(3)} 86%, ${k.c(2)} 90%, ${k.c(0)} 97%)`,
  ],
  eclipse: (k) => {
    const r = 31 * k.size;
    return [
      k.centred(`radial-gradient(circle closest-side, ${k.c(0)} 0, ${k.c(0)} ${r1(r * 0.93)}%, ${k.c(4)} ${r1(r * 0.98)}%, ${k.a(3, 0.85)} ${r1(r * 1.03)}%, ${k.a(2, 0.45)} ${r1(r * 1.2)}%, ${k.a(1, 0.25)} ${r1(r * 1.7)}%, transparent ${r1(r * 2.4)}%)`),
      `radial-gradient(18% 12% at ${k.near(-r * 0.25, -r * 0.8)}, ${k.a(3, 0.7 * k.extra + 0.2)}, transparent)`,
      `linear-gradient(${k.turn(180)}deg, ${k.c(0)}, ${k.c(1)})`,
    ];
  },
  rays: (k) => [
    k.centred(`radial-gradient(circle closest-side, ${k.c(4)} 0, ${k.a(3, 0.9)} ${r1(4 + k.extra * 10)}%, transparent ${r1(22 + k.extra * 20)}%)`),
    k.centred(`radial-gradient(circle closest-side, transparent 30%, ${k.a(0, 0.85)} 100%)`),
    `repeating-conic-gradient(from ${k.turn(4)}deg at ${r1(k.cx)}% ${r1(k.cy)}%, ${k.a(3, 0)} 0deg, ${k.a(3, 0.5)} 3deg, ${k.a(3, 0)} 7deg, ${k.a(2, 0.35)} 11deg, ${k.a(3, 0)} 16deg)`,
    k.centred(`radial-gradient(circle closest-side, ${k.c(2)} 0, ${k.c(1)} 50%, ${k.c(0)} 100%)`),
  ],
  drift: (k) => [
    glow(k, 90, 8, 30, 40, k.a(4, 0.9)),
    glow(k, 70, 70, 50, 60, k.a(2, 0.9)),
    `linear-gradient(${k.turn(118)}deg, ${k.c(0)}, ${k.c(1)} 30%, ${k.c(2)} 62%, ${k.c(3)} 88%, ${k.c(4)})`,
  ],
  edge: (k) => [
    k.centred(`radial-gradient(20% 16% at 50% 50%, transparent 88%, ${k.a(1, 0.45)} 92%, ${k.c(4)} 95%, ${k.c(3)} 97%, ${k.a(2, 0.6)} 99%, transparent 100%)`),
    k.centred(`radial-gradient(26% 22% at 50% 50%, transparent 60%, ${k.a(2, 0.18)} 76%, transparent 100%)`),
    `linear-gradient(${k.c(0)}, ${k.c(0)})`,
  ],
  bokeh: (k) => {
    const discs: string[] = [];
    for (let i = 0; i < 11; i++) {
      const colour = 1 + (i % Math.max(1, k.n - 1));
      const d = (8 + k.rand() * 10) * k.size;
      const soft = 70 + k.extra * 25;
      discs.push(
        `radial-gradient(circle closest-side, ${k.a(colour, 0.7)} 0, ${k.a(colour, 0.78)} ${r1(soft * 0.9)}%, transparent 100%) ${r1(k.x(k.rand() * 100))}% ${r1(k.y(k.rand() * 100))}% / ${r1(d)}% ${r1(d * 1.6)}% no-repeat`,
      );
    }
    return [...discs, `linear-gradient(${k.c(0)}, ${k.c(0)})`];
  },
};

const RECIPES: Partial<Record<LookId, Recipe>> = { ...LIGHT, ...GLOW };

/** The first colour with soft glows of the rest: for a look without a recipe of its own. */
const fallback: Recipe = (k) => [
  glow(k, 24, 30, 60, 70, k.a(1, 0.9)),
  glow(k, 76, 70, 60, 70, k.a(2, 0.85)),
  `linear-gradient(${k.c(0)}, ${k.c(0)})`,
];

/** The design as a CSS `background` value. */
export function cssStill(design: StillDesign): string {
  const k = kit(design);
  const layers = (RECIPES[design.look] ?? fallback)(k);
  // the ground is a plain colour under every layer, so a browser that drops a gradient still shows the design's colour
  return [...layers, k.c(0)].join(", ");
}

/** Whether a look has a still of its own. */
export function hasOwnStill(look: LookId): boolean {
  return look in RECIPES;
}
