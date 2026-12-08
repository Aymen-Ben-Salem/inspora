/*
 * THROWAWAY, with Image Effects ticket 03's engine test: the worker side of the presentation test
 * (present-entry.mjs). It draws a cheap picture with WebGL2 and times each way of getting it to the screen, so what
 * is left is the cost of presenting it: reading it back, transferToImageBitmap(), and drawing straight into the
 * page's own canvas (sent here with transferControlToOffscreen()). Each way runs twice, with premultipliedAlpha
 * true (WebGL's default) and false (the engine test's setting): in Safari up to 27.2, false makes every
 * transferToImageBitmap() read the whole canvas back (WebKit's GraphicsContextGLCocoa.mm).
 */
const VERT = `#version 300 es
in vec2 p;
out vec2 uv;
void main() { uv = p * 0.5 + 0.5; gl_Position = vec4(p, 0.0, 1.0); }`;
const FRAG = `#version 300 es
precision highp float;
in vec2 uv;
uniform float k;
out vec4 o;
void main() { o = vec4(fract(uv.x + k * 0.0131), uv.y, fract(k / 64.0), 1.0); }`;

const now = () => performance.now();
const median = (list) => { const s = [...list].sort((a, b) => a - b); return s[Math.floor(s.length / 2)]; };
const times = (n, fn) => Array.from({ length: n }, (_, i) => { const t0 = now(); fn(i); return now() - t0; });
const turn = () => new Promise((resolve) => setTimeout(resolve, 0));
const post = (m, transfer = []) => self.postMessage(m, transfer);
const MODES = [["premultipliedAlpha true (default)", true], ["premultipliedAlpha false", false]];

function painter(canvas, premultipliedAlpha) {
  const gl = canvas.getContext("webgl2", { alpha: false, antialias: false, depth: false, stencil: false, premultipliedAlpha, preserveDrawingBuffer: false });
  if (!gl) throw new Error("no WebGL2 on this canvas");
  const shader = (type, source) => {
    const s = gl.createShader(type);
    gl.shaderSource(s, source);
    gl.compileShader(s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s) ?? "compile failed");
    return s;
  };
  const program = gl.createProgram();
  gl.attachShader(program, shader(gl.VERTEX_SHADER, VERT));
  gl.attachShader(program, shader(gl.FRAGMENT_SHADER, FRAG));
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(program) ?? "link failed");
  gl.useProgram(program);
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
  const at = gl.getAttribLocation(program, "p");
  gl.enableVertexAttribArray(at);
  gl.vertexAttribPointer(at, 2, gl.FLOAT, false, 0, 0);
  const k = gl.getUniformLocation(program, "k"), one = new Uint8Array(4);
  return {
    gl,
    draw(frame) { gl.viewport(0, 0, canvas.width, canvas.height); gl.uniform1f(k, frame); gl.drawArrays(gl.TRIANGLES, 0, 3); },
    /** Waits for the GPU by reading one pixel (gl.finish() can return early). */
    wait() { gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, one); },
    /** Frees the GPU memory now, not when the canvas is collected (phones cap live WebGL contexts). */
    release() { gl.getExtension("WEBGL_lose_context")?.loseContext(); },
  };
}

const direct = { true: null, false: null }; // the page's own canvases, one for each premultipliedAlpha
const directPainters = { true: null, false: null };
let shown = null; // resolves when the page has a bitmap on screen

/** transferToImageBitmap() from a canvas nobody sees, the bitmap shown by the page. */
async function viaBitmap(rows, label, premultiplied, w, h) {
  const free = new OffscreenCanvas(w, h), A = painter(free, premultiplied), name = `bitmap ${premultiplied}`;
  for (let i = 0; i < 3; i++) { A.draw(i); A.wait(); }
  post({ t: "phase", name });
  const calls = [], trips = [], onPage = [];
  for (let i = 0; i < 5; i++) {
    A.draw(10 + i);
    A.wait();
    const t0 = now(), bitmap = free.transferToImageBitmap(), t1 = now();
    const answer = new Promise((resolve) => { shown = resolve; });
    post({ t: "bitmap", bitmap }, [bitmap]);
    const { pageMs } = await answer;
    calls.push(t1 - t0);
    trips.push(now() - t0);
    onPage.push(pageMs);
  }
  rows.push([`${label}: transferToImageBitmap(), in the worker`, median(calls), name]);
  rows.push([`${label}: the page's transferFromImageBitmap() on a bitmaprenderer canvas`, median(onPage), name]);
  rows.push([`${label}: transferToImageBitmap() until the page's next frame (round trip)`, median(trips), name]);
  A.release();
}

/** Drawing straight into the page's canvas: a frame and a turn of the worker's loop, and frames a second. */
async function viaPageCanvas(rows, label, premultiplied, w, h) {
  const canvas = direct[premultiplied];
  if (!canvas) { rows.push([`${label}: the page's own canvas, drawn in the worker`, "not offered (no transferControlToOffscreen)", ""]); return; }
  canvas.width = w;
  canvas.height = h;
  const P = (directPainters[premultiplied] ??= painter(canvas, premultiplied)), name = `direct ${premultiplied}`;
  for (let i = 0; i < 3; i++) { P.draw(i); await turn(); }
  post({ t: "phase", name });
  const t0 = now();
  for (let i = 0; i < 20; i++) { P.draw(20 + i); await turn(); }
  rows.push([`${label}: the page's own canvas, drawn in the worker (a frame and a turn of the worker's loop)`, (now() - t0) / 20, name]);
  if (typeof self.requestAnimationFrame === "function") {
    post({ t: "phase", name: `${name} frames` });
    const frames = await new Promise((resolve) => {
      let n = 0;
      const end = now() + 1000, tick = () => { P.draw(60 + n); n++; if (now() < end) self.requestAnimationFrame(tick); else resolve(n); };
      self.requestAnimationFrame(tick);
    });
    rows.push([`${label}: the page's own canvas, drawn on each of the worker's animation frames (frames in 1 s)`, frames, `${name} frames`]);
  }
  P.wait();
}

async function measure(w, h) {
  const rows = [], phase = (name) => post({ t: "phase", name });
  const free = new OffscreenCanvas(w, h), A = painter(free, true), pixels = new Uint8Array(w * h * 4);
  for (let i = 0; i < 3; i++) { A.draw(i); A.wait(); }
  phase("render");
  rows.push(["draw, then wait for the GPU (1 pixel read)", median(times(8, (i) => { A.draw(i); A.wait(); })), "render"]);
  phase("readPixels");
  rows.push(["draw, then read every pixel back (readPixels)", median(times(4, (i) => { A.draw(i); A.gl.readPixels(0, 0, w, h, A.gl.RGBA, A.gl.UNSIGNED_BYTE, pixels); })), "readPixels"]);
  phase("unseen");
  const t0 = now();
  for (let i = 0; i < 20; i++) { A.draw(40 + i); await turn(); }
  rows.push(["a canvas nobody sees (a frame and a turn of the worker's loop)", (now() - t0) / 20, "unseen"]);
  A.release();
  for (const [label, premultiplied] of MODES) await viaBitmap(rows, label, premultiplied, w, h);
  for (const [label, premultiplied] of MODES) await viaPageCanvas(rows, label, premultiplied, w, h);
  phase("");
  return rows;
}

self.onmessage = async (e) => {
  const m = e.data;
  if (m.t === "shown") { shown?.(m); return; }
  if (m.t === "hello") {
    direct.true = m.canvas ?? null;
    direct.false = m.canvasStraight ?? null;
    let webgl2 = false;
    try { webgl2 = !!new OffscreenCanvas(1, 1).getContext("webgl2"); } catch { /* no OffscreenCanvas */ }
    post({ t: "hello", facts: { "worker: OffscreenCanvas with WebGL2": webgl2, "worker: requestAnimationFrame": typeof self.requestAnimationFrame === "function" } });
    return;
  }
  if (m.t === "measure") {
    try { post({ t: "rows", rows: await measure(m.w, m.h) }); } catch (error) { post({ t: "error", error: `${error}`.slice(0, 400) }); }
  }
};
