import { blur3 } from "../grid";

// Flow lines: the way a picture's forms run, and evenly spaced lines along it, so a cut or a stroke follows a cheek
// round and runs with an edge instead of across it. Ported from his `flowField` and `streams` (effects.js at dd71277).
// Linocut carves its gouges along them; Contour draws them.

/**
 * The way the forms run at each cell, a unit vector (x, y) a cell: the structure tensor of a tone field, blurred
 * (three boxes of radius r), turned a quarter to lie along its contours. `bias` is a faint grain at `angle`
 * (radians; level by default), so calm areas run that way.
 */
export function flowField(T: ArrayLike<number>, cols: number, rows: number, r: number, bias = 0.12, angle = 0): Float32Array {
  const n = cols * rows, A = new Float32Array(n), B = new Float32Array(n), C = new Float32Array(n), D = new Float32Array(n * 2);
  const ca = Math.cos(angle), sa = Math.sin(angle);
  let m = 0;
  for (let y = 0, k = 0; y < rows; y++)
    for (let x = 0; x < cols; x++, k++) {
      const gx0 = T[k + (x < cols - 1 ? 1 : 0)] - T[k - (x > 0 ? 1 : 0)], gy0 = T[k + (y < rows - 1 ? cols : 0)] - T[k - (y > 0 ? cols : 0)];
      const gx = gx0 * ca + gy0 * sa, gy = -gx0 * sa + gy0 * ca; // in the frame turned by angle
      A[k] = gx * gx;
      B[k] = gx * gy;
      C[k] = gy * gy;
      m += A[k] + C[k];
    }
  const a = blur3(A, cols, rows, r), b = blur3(B, cols, rows, r), c = blur3(C, cols, rows, r), level = (bias * m) / n + 1e-9;
  for (let k = 0; k < n; k++) {
    const th = 0.5 * Math.atan2(2 * b[k], a[k] - c[k] - level), ux = -Math.sin(th), uy = Math.cos(th); // calm: along the turned x axis
    D[k * 2] = ux * ca - uy * sa;
    D[k * 2 + 1] = ux * sa + uy * ca;
  }
  return D;
}

/** `to` holding `from` at its start. */
function wider<T extends Float64Array | Int32Array>(from: T, to: T): T {
  to.set(from);
  return to;
}

/**
 * Evenly spaced lines along a flow field (Jobard and Lefer's): a line grows both ways from its seed until it comes
 * within `test` × the spacing of any line (itself too), leaves the frame or turns sharply (a whorl's centre). New
 * seeds sit a spacing out on either side of each finished line, so the next runs beside it, and a scan seeds what is
 * left. D is flowField's, gc × gr cells over a W × H frame; spacing(x, y) is the spacing there, at least d0. Each
 * line is a run of points x, y, x, y… in the frame's pixels.
 */
export function streams(D: Float32Array, gc: number, gr: number, W: number, H: number, spacing: (x: number, y: number) => number, d0: number, test: number): number[][] {
  const gx = W / gc, gy = H / gr, cs = d0 * test, bc = Math.ceil(W / cs) + 2, br = Math.ceil(H / cs) + 2, head = new Int32Array(bc * br).fill(-1);
  const out: number[][] = [], queue: number[] = [];
  // every point laid so far, in buckets of side cs (each bucket's points linked from head through Nx)
  let size = 1 << 12, count = 0, X = new Float64Array(size), Y = new Float64Array(size), Id = new Int32Array(size), Ix = new Int32Array(size), Nx = new Int32Array(size);
  const h = Math.max(d0 * 0.3, 3.5); // a step of at least 3.5 px: finer adds cost, not shape
  const K = Math.ceil((2.2 * test * d0) / h);
  let vx = 0, vy = 0;
  // the field at a point, each corner turned to agree with the way the line came, so the bilinear mix never cancels
  const dir = (x: number, y: number, px: number, py: number) => {
    const fx0 = Math.min(gc - 1, Math.max(0, x / gx - 0.5)), fy0 = Math.min(gr - 1, Math.max(0, y / gy - 0.5)), i = fx0 | 0, j = fy0 | 0, fx = fx0 - i, fy = fy0 - j;
    const i1 = Math.min(gc - 1, i + 1), j1 = Math.min(gr - 1, j + 1);
    let q = (j * gc + i) * 2, w = (1 - fx) * (1 - fy), s = D[q] * px + D[q + 1] * py < 0 ? -w : w, ax = D[q] * s, ay = D[q + 1] * s;
    q = (j * gc + i1) * 2;
    w = fx * (1 - fy);
    s = D[q] * px + D[q + 1] * py < 0 ? -w : w;
    ax += D[q] * s;
    ay += D[q + 1] * s;
    q = (j1 * gc + i) * 2;
    w = (1 - fx) * fy;
    s = D[q] * px + D[q + 1] * py < 0 ? -w : w;
    ax += D[q] * s;
    ay += D[q + 1] * s;
    q = (j1 * gc + i1) * 2;
    w = fx * fy;
    s = D[q] * px + D[q + 1] * py < 0 ? -w : w;
    ax += D[q] * s;
    ay += D[q + 1] * s;
    const m = Math.hypot(ax, ay) || 1;
    vx = ax / m;
    vy = ay / m;
  };
  const add = (x: number, y: number, id: number, ix: number) => {
    if (count === size) {
      size *= 2;
      X = wider(X, new Float64Array(size));
      Y = wider(Y, new Float64Array(size));
      Id = wider(Id, new Int32Array(size));
      Ix = wider(Ix, new Int32Array(size));
      Nx = wider(Nx, new Int32Array(size));
    }
    const b = Math.min(br - 1, Math.max(0, ((y / cs) | 0) + 1)) * bc + Math.min(bc - 1, Math.max(0, ((x / cs) | 0) + 1));
    X[count] = x;
    Y[count] = y;
    Id[count] = id;
    Ix[count] = ix;
    Nx[count] = head[b];
    head[b] = count++;
  };
  // a point of another line (or of this one, further along it than K steps) within √r2 of x, y in bucket b
  const near = (b: number, x: number, y: number, r2: number, id: number, ix: number) => {
    for (let p = head[b]; p >= 0; p = Nx[p]) {
      const dx = X[p] - x, dy = Y[p] - y;
      if (dx * dx + dy * dy < r2 && (Id[p] !== id || Math.abs(Ix[p] - ix) > K)) return true;
    }
    return false;
  };
  // no such point within r: the point's own bucket first, where a line it would crowd nearly always lies
  const free = (x: number, y: number, r: number, id: number, ix: number) => {
    const R = Math.ceil(r / cs), ci = Math.min(bc - 1, Math.max(0, ((x / cs) | 0) + 1)), cj = Math.min(br - 1, Math.max(0, ((y / cs) | 0) + 1)), r2 = r * r, own = cj * bc + ci;
    if (near(own, x, y, r2, id, ix)) return false;
    const i0 = Math.max(0, ci - R), i1 = Math.min(bc - 1, ci + R), j1 = Math.min(br - 1, cj + R);
    for (let j = Math.max(0, cj - R); j <= j1; j++)
      for (let b = j * bc + i0, e = j * bc + i1; b <= e; b++) if (b !== own && near(b, x, y, r2, id, ix)) return false;
    return true;
  };
  const grow = (x: number, y: number, ux: number, uy: number, id: number, sg: number, pts: number[]) => {
    for (let n = 1; n < 6000; n++) {
      dir(x, y, ux, uy);
      const ax = vx, ay = vy;
      dir(x + (ax * h) / 2, y + (ay * h) / 2, ax, ay); // a midpoint step: smooth arcs at a coarse step
      const x2 = x + vx * h, y2 = y + vy * h;
      if (x2 < -d0 || y2 < -d0 || x2 > W + d0 || y2 > H + d0 || vx * ux + vy * uy < 0.6 || !free(x2, y2, test * spacing(x2, y2), id, sg * n)) break; // off the frame, a sharp turn or too near
      add(x2, y2, id, sg * n);
      pts.push(x2, y2);
      x = x2;
      y = y2;
      ux = vx;
      uy = vy;
    }
  };
  const line = (x: number, y: number) => {
    if (x < 0 || y < 0 || x > W || y > H || !free(x, y, spacing(x, y) * 0.95, -1, 0)) return;
    const id = out.length, fw: number[] = [], bw: number[] = [];
    add(x, y, id, 0);
    dir(x, y, 1, 0.001);
    const ux = vx, uy = vy;
    grow(x, y, ux, uy, id, 1, fw);
    grow(x, y, -ux, -uy, id, -1, bw);
    const p: number[] = [];
    for (let i = bw.length - 2; i >= 0; i -= 2) p.push(bw[i], bw[i + 1]);
    p.push(x, y);
    for (const v of fw) p.push(v);
    out.push(p);
    for (let i = 2, step = Math.max(1, Math.round(spacing(x, y) / h / 2)) * 2; i < p.length - 2; i += step) { // seeds a spacing out on both sides
      const tx = p[i + 2] - p[i - 2], ty = p[i + 3] - p[i - 1], m = Math.hypot(tx, ty) || 1, d = spacing(p[i], p[i + 1]);
      queue.push(p[i] - (ty / m) * d, p[i + 1] + (tx / m) * d, p[i] + (ty / m) * d, p[i + 1] - (tx / m) * d);
    }
  };
  line(W / 2, H / 2);
  for (let q = 0; q < queue.length; q += 2) line(queue[q], queue[q + 1]);
  for (let y = d0 / 2; y < H; y += d0)
    for (let x = d0 / 2; x < W; x += d0) { // what the seeding missed
      const n0 = queue.length;
      line(x, y);
      for (let q = n0; q < queue.length; q += 2) line(queue[q], queue[q + 1]);
    }
  return out;
}
