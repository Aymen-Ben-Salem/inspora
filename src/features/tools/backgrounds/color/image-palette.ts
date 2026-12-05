import { chromaOf, linearToOklab, type Oklab, oklabToHex, srgbToLinear } from "./oklab";
import { MIN_COLOURS } from "./palette";

// Colours from a picture: k-means clustering in OKLab over a small copy of the image, done in the browser. The
// picture is read from the person's own file and never leaves their device: nothing is uploaded or stored.

/** The picture is shrunk to this width before clustering (a tall strip to at most four times as tall). */
const WIDTH = 96;
const MAX_HEIGHT = 384;
const CLUSTERS = 8;
const ROUNDS = 16;
/** Two colours closer than this in OKLab count as one. */
const DISTINCT = 0.08;

const SRGB_TO_LINEAR = Array.from({ length: 256 }, (_, v) => srgbToLinear(v / 255));
const distance2 = (p: Oklab, q: Oklab) => (p[0] - q[0]) ** 2 + (p[1] - q[1]) ** 2 + (p[2] - q[2]) ** 2;

/**
 * Up to `count` colours that stand for a picture, darkest first, from its RGBA pixels (as a canvas gives them).
 * Clusters are ranked by how much of the picture they cover, colourful ones raised over greys, and near
 * duplicates dropped. A one-colour picture gives that colour with a darker and a lighter one, so a palette always
 * has at least two. Transparent pixels don't count. Null when no pixel shows.
 */
export function paletteFromPixels(rgba: ArrayLike<number>, count = 5): string[] | null {
  const pixels: Oklab[] = [];
  for (let i = 0; i + 3 < rgba.length; i += 4) {
    if (rgba[i + 3] <= 128) continue;
    pixels.push(linearToOklab(SRGB_TO_LINEAR[rgba[i]], SRGB_TO_LINEAR[rgba[i + 1]], SRGB_TO_LINEAR[rgba[i + 2]]));
  }
  if (!pixels.length) return null;

  // Start the clusters spread from dark to light, so the same picture always gives the same colours.
  pixels.sort((p, q) => p[0] - q[0]);
  let centres: Oklab[] = Array.from({ length: CLUSTERS }, (_, k) => pixels[Math.floor(((k + 0.5) / CLUSTERS) * pixels.length)]);
  const nearest = new Int32Array(pixels.length);
  for (let round = 0; round < ROUNDS; round++) {
    pixels.forEach((p, i) => {
      let best = 0;
      let bestDistance = Infinity;
      centres.forEach((c, k) => {
        const d = distance2(p, c);
        if (d < bestDistance) {
          bestDistance = d;
          best = k;
        }
      });
      nearest[i] = best;
    });
    const sums = centres.map(() => [0, 0, 0, 0]);
    pixels.forEach((p, i) => {
      const s = sums[nearest[i]];
      s[0] += p[0];
      s[1] += p[1];
      s[2] += p[2];
      s[3]++;
    });
    centres = centres.map((c, k) => (sums[k][3] ? [sums[k][0] / sums[k][3], sums[k][1] / sums[k][3], sums[k][2] / sums[k][3]] : c));
  }

  const share = centres.map(() => 0);
  nearest.forEach((k) => share[k]++);
  const ranked = centres
    .map((c, k) => ({ c, weight: (share[k] / pixels.length) * (0.4 + chromaOf(c) * 8) }))
    .filter((x) => x.weight > 0.004)
    .sort((x, y) => y.weight - x.weight);
  const kept: Oklab[] = [];
  for (const { c } of ranked) {
    if (kept.length < count && kept.every((k) => Math.sqrt(distance2(k, c)) > DISTINCT)) kept.push(c);
  }
  if (kept.length < MIN_COLOURS) {
    const [L, a, b] = kept[0];
    kept.push([Math.max(0.08, L - 0.3), a, b], [Math.min(0.97, L + 0.25), a * 0.6, b * 0.6]);
  }
  return kept.sort((p, q) => p[0] - q[0]).map(oklabToHex);
}

export class ImagePaletteError extends Error {
  constructor(readonly reason: "not-an-image" | "unreadable" | "empty") {
    super(reason === "not-an-image" ? "That isn't an image." : reason === "empty" ? "That image has nothing visible in it." : "That image couldn't be read.");
  }
}

/** Colours from an image file the person picked or dropped, read in their browser (see paletteFromPixels). */
export async function paletteFromImage(file: Blob, count = 5): Promise<string[]> {
  if (!file.type.startsWith("image/")) throw new ImagePaletteError("not-an-image");
  const url = URL.createObjectURL(file);
  try {
    const image = new Image();
    image.src = url;
    try {
      await image.decode();
    } catch {
      throw new ImagePaletteError("unreadable");
    }
    const width = WIDTH;
    const height = Math.max(1, Math.min(MAX_HEIGHT, Math.round((WIDTH * image.naturalHeight) / Math.max(1, image.naturalWidth))));
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext("2d", { willReadFrequently: true });
    if (!context) throw new ImagePaletteError("unreadable");
    context.drawImage(image, 0, 0, width, height);
    const colours = paletteFromPixels(context.getImageData(0, 0, width, height).data, count);
    if (!colours) throw new ImagePaletteError("empty");
    return colours;
  } finally {
    URL.revokeObjectURL(url);
  }
}
