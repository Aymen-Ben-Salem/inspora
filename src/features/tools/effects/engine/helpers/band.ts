import type { Subject } from "./subject";

// Where a band eating in from one side of the frame should start, and how deep it should go, so it takes as little of
// the subject as it can: Dust blows the picture away from a side, Burn sets it alight from a side or corner. Ported
// from his `bandPick` (the Nov 29 fixes of Dust and Burn, effects.js at dd71277).

/**
 * For each direction, a unit vector in the frame's pixels pointing from the side the band starts at into the frame,
 * the subject's cells are ordered along it, 0 at that side to 1 at the far one; a band is the part below `w`. Picks
 * the direction and the depth `w`, in [w0, w1] by hundredths, with the least subject within `w + margin`, deeper
 * being better and ties going to the earlier direction (an effect lists its own default first). Returns the
 * direction's index and the depth.
 */
export function bandPick(subject: Pick<Subject, "mask" | "cols" | "rows">, W: number, H: number, dirs: readonly (readonly [number, number])[], w0: number, w1: number, margin: number): { i: number; w: number } {
  const { mask, cols, rows } = subject;
  let total = 0;
  for (const m of mask) total += m;
  let best = 1e9, bi = 0, bw = w0;
  dirs.forEach(([ux, uy], di) => {
    const ends = [0, W * ux, H * uy, W * ux + H * uy], p0 = Math.min(...ends), span = Math.max(...ends) - p0, hist = new Float64Array(101);
    for (let j = 0, k = 0; j < rows; j++)
      for (let i = 0; i < cols; i++, k++) {
        const t = (((i + 0.5) / cols) * W * ux + ((j + 0.5) / rows) * H * uy - p0) / span;
        hist[Math.min(100, Math.max(0, Math.round(t * 100)))] += mask[k];
      }
    const cum = new Float64Array(102);
    for (let q = 0; q <= 100; q++) cum[q + 1] = cum[q] + hist[q];
    for (let w = w0; w <= w1 + 1e-6; w += 0.01) {
      const taken = cum[Math.min(101, Math.round((w + margin) * 100) + 1)] / Math.max(1e-6, total), score = taken * 12 - w * 1.2 + di * 0.02;
      if (score < best) {
        best = score;
        bi = di;
        bw = w;
      }
    }
  });
  return { i: bi, w: bw };
}
