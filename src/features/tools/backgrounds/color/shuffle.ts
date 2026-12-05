import { chromaOf, hexToOklab, hueOf, oklchToHex } from "./oklab";
import { type Swatches, shufflesLight, unlocked } from "./palette";

// Shuffle: a new palette that holds together, built in OKLCH (lightness, chroma, hue), where a step of lightness
// looks the same size in every hue. Each press picks one of several schemes at random (one hue family, a ground
// and its complement, a triad, a dark ground with a glow…), so it never feels like the same few palettes. A
// light palette gets a light scheme, every new colour at lightness 0.8 or more, so paper stays paper.
// General colour technique; the schemes follow Marko's (dd71277), written again here.

type Lch = [L: number, C: number, h: number];
/** A scheme: n colours, from a source of random numbers in 0..1. */
type Scheme = (n: number, random: () => number) => Lch[];

const TURN = Math.PI * 2;
const THIRD = TURN / 3;
const either = (random: () => number) => (random() < 0.5 ? -1 : 1);
/** n colours across t = 0..1 (one colour sits at 0). */
const across = (n: number, colour: (t: number, i: number) => Lch): Lch[] =>
  Array.from({ length: n }, (_, i) => colour(n > 1 ? i / (n - 1) : 0, i));

/** Light schemes: every colour at lightness 0.8 or more. */
const LIGHT: readonly Scheme[] = [
  // paper: near-whites with a whisper of one hue, the shadow first
  (n, r) => {
    const h = r() * TURN, arc = (r() - 0.5) * 0.8, C = 0.008 + r() * 0.03;
    return across(n, (t) => [0.83 + 0.155 * t, C * (1 - 0.6 * t), h + arc * t]);
  },
  // pastels: several soft hues along an arc
  (n, r) => {
    const h = r() * TURN, arc = (0.6 + r() * 1.6) * either(r), C = 0.035 + r() * 0.055;
    return across(n, (t) => [0.84 + 0.12 * t, C * (1 - 0.4 * t), h + arc * t]);
  },
  // near-whites with one soft accent across the wheel
  (n, r) => {
    const h = r() * TURN, accentHue = h + (r() < 0.5 ? Math.PI : 2.1) * either(r), accent = Math.floor(r() * n);
    return across(n, (t, i) => (i === accent ? [0.8 + r() * 0.06, 0.07 + r() * 0.05, accentHue] : [0.86 + 0.11 * t, 0.012 + r() * 0.02, h]));
  },
  // a pastel triad
  (n, r) => {
    const h = r() * TURN;
    return across(n, (t, i) => [0.83 + 0.13 * t, 0.04 + r() * 0.04, h + i * THIRD + r() * 0.3]);
  },
];

/** The other schemes: from one hue family to triads and dark grounds with a glow. */
const BOLD: readonly Scheme[] = [
  // one hue family drifting along an arc, dark to light or light to dark
  (n, r) => {
    const h = r() * TURN, arc = (0.35 + r() * 1.1) * either(r), dark = r() < 0.55, C = 0.07 + r() * 0.1;
    return across(n, (t) => [dark ? 0.2 + 0.72 * t ** 1.1 : 0.97 - 0.5 * t, C * Math.sin(Math.PI * (0.15 + 0.85 * t)) + 0.01, h + arc * t]);
  },
  // analogous and vivid
  (n, r) => {
    const h = r() * TURN, arc = (0.3 + r() * 0.7) * either(r), C = 0.12 + r() * 0.09;
    return across(n, (t) => [0.3 + 0.6 * t, C * (0.6 + 0.4 * Math.sin(Math.PI * t)), h + arc * t]);
  },
  // a ground and its complement
  (n, r) => {
    const h = r() * TURN, complement = h + Math.PI + (r() - 0.5) * 0.8;
    return across(n, (t) => (t < 0.6 ? [0.22 + 0.5 * t, 0.06 + 0.12 * t, h] : [0.6 + 0.35 * (t - 0.6), 0.14 + r() * 0.06, complement]));
  },
  // a triad at mid lightness
  (n, r) => {
    const h = r() * TURN, L = 0.55 + r() * 0.2;
    return across(n, (_, i) => [L + (r() - 0.5) * 0.2, 0.1 + r() * 0.05, h + i * THIRD + (r() - 0.5) * 0.4]);
  },
  // night: a dark ground and a glow
  (n, r) => {
    const h = r() * TURN, glow = h + (r() - 0.5) * 2.4;
    return across(n, (t) => (t < 0.5 ? [0.12 + 0.14 * t, 0.02 + 0.05 * t, h] : [0.45 + 0.38 * t, 0.12 + r() * 0.05, glow + t * 0.6]));
  },
  // a warm sunset: plum through coral to gold
  (n, r) => {
    const h = 0.2 + r() * 1.2;
    return across(n, (t) => [0.32 + 0.55 * t, 0.1 + 0.08 * Math.sin(Math.PI * t), h - 1.4 + 2 * t]);
  },
];

/** A palette from a random scheme: light ones for a light palette. */
export function schemePalette(n: number, light: boolean, random: () => number = Math.random): Lch[] {
  const schemes = light ? LIGHT : BOLD;
  return schemes[Math.floor(random() * schemes.length)](n, random);
}

const labOf = ([L, C, h]: Lch) => [L, C * Math.cos(h), C * Math.sin(h)] as const;

/** How far a new palette is from the one on screen: the mean OKLab distance, colour by colour. */
function distance(next: readonly Lch[], old: readonly string[]): number {
  return next.reduce((sum, lch, i) => {
    const [L, a, b] = labOf(lch);
    const [L0, a0, b0] = hexToOklab(old[i % old.length]);
    return sum + Math.hypot(L - L0, a - a0, b - b0);
  }, 0) / next.length;
}

/**
 * Shuffle: new colours in place of the unlocked ones. Without a lock, 3 to 5 colours (as many as there were,
 * within that); with one, as many as there were, the locked ones kept in their places and the new ones turned
 * round to the first locked colour's hue, so they belong with it. A new palette must look new: a few tries until
 * it is clearly away from the one on screen.
 */
export function shuffleColours({ colours, locks }: Swatches, random: () => number = Math.random): Swatches {
  const anyLocked = locks.some(Boolean);
  const light = shufflesLight(colours);
  const n = anyLocked ? colours.length : Math.max(3, Math.min(5, colours.length));
  const enough = light ? 0.03 : 0.12;
  let next = schemePalette(n, light, random);
  for (let tries = 0; tries < 6 && distance(next, colours) < enough; tries++) next = schemePalette(n, light, random);

  const first = locks.indexOf(true);
  if (first >= 0) {
    const kept = hexToOklab(colours[first]);
    // a grey has no hue to turn to
    if (chromaOf(kept) > 0.02) {
      const turn = hueOf(kept) - next[first][2];
      next = next.map(([L, C, h]) => [L, C, h + turn]);
    }
  }
  return {
    colours: next.map((lch, i) => (anyLocked && locks[i] ? colours[i] : oklchToHex(...lch))),
    locks: anyLocked ? [...locks] : unlocked(n),
  };
}
