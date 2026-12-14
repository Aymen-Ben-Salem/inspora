/*
 * The Safari check's page for Image Effects' engine: a GitHub Mac opens it in Safari and in iPhone simulators
 * (run.mjs serves it; build.mjs bundles it). It starts the real engine in its worker, draws the designs the GPU tests
 * draw (engine/testing/jobs.ts) on the test card, and compares each with Chromium's result (engine/results/safari/):
 * what works in Safari, and whether it draws the same. It also loses the GPU context on purpose, and times each
 * effect at 1536 px: the Mac's speed, not a phone's, so never read phone speed from it. Before that it draws text
 * blocks: a font loaded in the worker, other scripts, a font that won't load, and the placements. Last, or when the engine
 * doesn't take the picture, it walks the engine's way in for a picture step by step in a worker of its own. It also
 * makes each export file in the worker (ticket 15): formats, sizes, Split, an SVG and clip frames.
 */
import { layerAt, jobFor, median, watchThread } from "../../src/features/tools/effects/dev/sheet.ts";
import { createEngine, showFrame } from "../../src/features/tools/effects/engine/client.ts";
import { CARD, cardPixels } from "../../src/features/tools/effects/engine/testing/card.ts";
import { jobOf, SAFARI_CASES, SAFARI_SIZE } from "../../src/features/tools/effects/engine/testing/jobs.ts";
import { EFFECTS } from "../../src/features/tools/effects/table.ts";
import { connect, countFrames, describe } from "./server-link.mjs";

const statusLine = document.getElementById("status");
const canvas = document.getElementById("frame");
const say = (text) => { statusLine.textContent = text; };
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const lines = [`Safari check: ${navigator.userAgent}`, ""];
let link = null;

/** An image's pixels, rows top first, as a canvas reads them. */
async function pixelsOf(url) {
  const bitmap = await createImageBitmap(await (await fetch(url)).blob(), { premultiplyAlpha: "none", colorSpaceConversion: "none" });
  const c = document.createElement("canvas");
  c.width = bitmap.width;
  c.height = bitmap.height;
  const context = c.getContext("2d", { willReadFrequently: true });
  context.drawImage(bitmap, 0, 0);
  return { width: c.width, height: c.height, data: context.getImageData(0, 0, c.width, c.height).data };
}

/** The test card made into a PNG by a canvas, as an export might be: null where the browser gives nothing. */
function cardBlob() {
  const c = document.createElement("canvas");
  c.width = CARD.width;
  c.height = CARD.height;
  c.getContext("2d").putImageData(new ImageData(new Uint8ClampedArray(cardPixels()), CARD.width, CARD.height), 0, 0);
  return new Promise((resolve) => c.toBlob(resolve, "image/png"));
}

/** As the GPU tests measure it (engine/testing/compare.ts): the mean difference a channel, and the share off by more than 24. */
function difference(a, b) {
  if (a.width !== b.width || a.height !== b.height) return { mean: 255, off: 1 };
  let sum = 0, off = 0;
  for (let i = 0; i < a.data.length; i += 4) {
    let worst = 0;
    for (let c = 0; c < 3; c++) { const d = Math.abs(a.data[i + c] - b.data[i + c]); sum += d; worst = Math.max(worst, d); }
    if (worst > 24) off++;
  }
  const n = a.data.length / 4;
  return { mean: sum / (n * 3), off: off / n };
}
const verdict = (d) => (d.mean < 1 && d.off < 0.005 ? "SAME" : d.mean < 3 && d.off < 0.03 ? "CLOSE" : "DIFFERENT");

/** `promise`, or an error saying what never came: a stalled step then names itself in the report. */
const within = (what, seconds, promise) => Promise.race([promise, sleep(seconds * 1000).then(() => { throw new Error(`${what}: no answer after ${seconds} s`); })]);

/** Whether a module worker of the page's own starts here and gets a WebGL 2 context off the page: said in words. */
async function probeWorker() {
  const code = `let said = "it started";
try { said = new OffscreenCanvas(1, 1).getContext("webgl2") ? "it started and got a WebGL 2 context" : "it started but got no WebGL 2 context"; }
catch (error) { said = "it started but OffscreenCanvas failed: " + error; }
postMessage(said);`;
  const url = URL.createObjectURL(new Blob([code], { type: "text/javascript" })), worker = new Worker(url, { type: "module" });
  try {
    return await within("a worker of the page's own", 30, new Promise((resolve) => {
      worker.onmessage = (event) => resolve(`A worker of the page's own: ${event.data}.`);
      worker.onerror = (event) => resolve(`A worker of the page's own: failed (${event.message ?? "no message"}).`);
    }));
  } catch (error) {
    return `${error.message}.`;
  } finally {
    worker.terminate();
    URL.revokeObjectURL(url);
  }
}

/**
 * Runs in a worker of the page's own (see probePicture), so it can use nothing from outside itself: the engine's way
 * in for a picture, one step at a time, each said before and after it runs, then "end". It starts building programs
 * first, as the engine does when it starts, and waits on them only after the picture is on a texture.
 */
function pictureProbe() {
  const NL = String.fromCharCode(10), say = (text) => postMessage(text);
  const timed = async (what, work) => {
    say(`${what}…`);
    const t0 = performance.now(), result = await work();
    say(`${what}: ${result ?? "done"} (${Math.round(performance.now() - t0)} ms)`);
  };
  const shader = (gl, type, lines) => {
    const s = gl.createShader(type);
    gl.shaderSource(s, ["#version 300 es", "precision highp float;", ...lines].join(NL));
    gl.compileShader(s);
    return s;
  };
  onmessage = async ({ data: blob }) => {
    try {
      const gl = new OffscreenCanvas(1, 1).getContext("webgl2", { alpha: false, antialias: false, depth: false, stencil: false, preserveDrawingBuffer: false });
      const parallel = gl.getExtension("KHR_parallel_shader_compile"), programs = [];
      await timed("starting 12 program builds", () => {
        for (let i = 0; i < 12; i++) {
          const p = gl.createProgram();
          gl.attachShader(p, shader(gl, gl.VERTEX_SHADER, ["void main() { gl_Position = vec4(gl_VertexID == 1 ? 3.0 : -1.0, gl_VertexID == 2 ? 3.0 : -1.0, 0.0, 1.0); }"]));
          gl.attachShader(p, shader(gl, gl.FRAGMENT_SHADER, ["uniform sampler2D u_src;", "out vec4 o_col;", `void main() { vec4 c = texelFetch(u_src, ivec2(gl_FragCoord.xy), 0); o_col = vec4(c.rgb * c.a + (1.0 - c.a) * ${i + 1}.0 / 12.0, 1.0); }`]));
          gl.linkProgram(p);
          programs.push(p);
        }
        return parallel ? "with KHR_parallel_shader_compile" : "without KHR_parallel_shader_compile";
      });
      await timed("reading the file", async () => `${(await blob.arrayBuffer()).byteLength} bytes`);
      const engine = { premultiplyAlpha: "none", imageOrientation: "from-image", colorSpaceConversion: "default" };
      const kinds = [["no options", {}], ["premultiplyAlpha none", { premultiplyAlpha: "none" }], ["imageOrientation from-image", { imageOrientation: "from-image" }], ["colorSpaceConversion default", { colorSpaceConversion: "default" }], ["the engine's options", engine]];
      for (const [name, options] of kinds) {
        await timed(`decoding with ${name}`, async () => {
          const b = await createImageBitmap(blob, options), size = `${b.width}×${b.height}`;
          b.close();
          return size;
        });
      }
      const bitmap = await createImageBitmap(blob, engine), w = bitmap.width, h = bitmap.height;
      const texture = (width, height) => {
        const t = gl.createTexture();
        gl.bindTexture(gl.TEXTURE_2D, t);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, width, height, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
        return t;
      };
      const pixel = (t) => {
        const fb = gl.createFramebuffer(), px = new Uint8Array(4);
        gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
        gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, t, 0);
        gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px);
        return [...px].join(",");
      };
      const raw = texture(w, h), flat = texture(w, h);
      await timed("putting it on a texture", () => {
        gl.bindTexture(gl.TEXTURE_2D, raw);
        gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
        gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
        gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, gl.RGBA, gl.UNSIGNED_BYTE, bitmap);
        return `a pixel reads ${pixel(raw)}`;
      });
      bitmap.close();
      if (parallel) {
        await timed("waiting for the builds, as the extension says", async () => {
          const done = () => programs.every((p) => gl.getProgramParameter(p, parallel.COMPLETION_STATUS_KHR));
          for (const t0 = performance.now(); performance.now() - t0 < 10_000 && !done(); ) await new Promise((r) => setTimeout(r, 4));
          return done() ? "all built" : "not all built after 10 s";
        });
      }
      await timed("asking whether one linked", () => (gl.getProgramParameter(programs[0], gl.LINK_STATUS) ? "linked" : `failed: ${gl.getProgramInfoLog(programs[0])}`));
      await timed("drawing with it", () => {
        gl.bindFramebuffer(gl.FRAMEBUFFER, gl.createFramebuffer());
        gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, flat, 0);
        gl.viewport(0, 0, w, h);
        gl.useProgram(programs[0]);
        gl.activeTexture(gl.TEXTURE0);
        gl.bindTexture(gl.TEXTURE_2D, raw);
        gl.uniform1i(gl.getUniformLocation(programs[0], "u_src"), 0);
        gl.drawArrays(gl.TRIANGLES, 0, 3);
        return `a pixel reads ${pixel(flat)}`;
      });
      await timed("building its mip levels", () => {
        gl.bindTexture(gl.TEXTURE_2D, flat);
        gl.generateMipmap(gl.TEXTURE_2D);
        return `GL error ${gl.getError()}`;
      });
    } catch (error) {
      say(`failed: ${error}`);
    }
    say("end");
  };
}

/**
 * The engine's way in for a picture, step by step in a worker of the page's own (pictureProbe), with the card's PNG:
 * each step it got through, and the one it stalled on, in words.
 */
async function probePicture(blob) {
  const url = URL.createObjectURL(new Blob([`(${pictureProbe})();`], { type: "text/javascript" })), worker = new Worker(url, { type: "module" });
  const said = [];
  try {
    await new Promise((resolve) => {
      let timer = 0;
      const wait = () => {
        clearTimeout(timer);
        timer = setTimeout(() => (said.push("no answer after 20 s"), resolve()), 20_000);
      };
      worker.onmessage = (event) => {
        if (event.data === "end") return (clearTimeout(timer), resolve());
        said.push(event.data);
        wait();
      };
      worker.onerror = (event) => (clearTimeout(timer), said.push(`the worker failed: ${event.message ?? "no message"}`), resolve());
      wait();
      worker.postMessage(blob);
    });
  } finally {
    worker.terminate();
    URL.revokeObjectURL(url);
  }
  // a step that finished says so on a line of its own: keep only the steps that never did
  return said.filter((line, i) => !(line.endsWith("…") && said[i + 1]?.startsWith(line.slice(0, -1))));
}

/**
 * A font from another origin, loaded in a worker both ways: by its address (FontFace with url()), and from bytes the
 * worker fetched. The user's iPhone never got a text font by address from the media storage (2026-12-14).
 */
function fontProbe() {
  onmessage = async ({ data: address }) => {
    const within = (ms, work) => Promise.race([work, new Promise((_, no) => setTimeout(() => no(new Error("no answer after " + ms / 1000 + " s")), ms))]);
    const tried = async (name, work) => {
      try { await within(15_000, work()); postMessage(name + ": loaded"); }
      catch (error) { postMessage(name + ": failed (" + (error?.name ?? "") + " " + (error?.message ?? error) + ")"); }
    };
    await tried("by address", async () => self.fonts.add(await new FontFace("Probe Address", "url(" + JSON.stringify(address) + ")").load()));
    await tried("from fetched bytes", async () => {
      const answer = await fetch(address, { mode: "cors", credentials: "omit" });
      if (!answer.ok) throw new Error(String(answer.status));
      self.fonts.add(await new FontFace("Probe Bytes", await answer.arrayBuffer()).load());
    });
    postMessage("end");
  };
}

async function probeFonts(address) {
  const url = URL.createObjectURL(new Blob([`(${fontProbe})();`], { type: "text/javascript" })), worker = new Worker(url, { type: "module" });
  const said = [];
  try {
    await new Promise((resolve) => {
      const timer = setTimeout(() => (said.push("no answer after 45 s"), resolve()), 45_000);
      worker.onmessage = (event) => (event.data === "end" ? (clearTimeout(timer), resolve()) : said.push(event.data));
      worker.onerror = (event) => (clearTimeout(timer), said.push(`the worker failed: ${event.message ?? "no message"}`), resolve());
      worker.postMessage(address);
    });
  } finally {
    worker.terminate();
    URL.revokeObjectURL(url);
  }
  return said;
}

async function main() {
  link = await connect();
  const report = () => void link.post("/results", lines.join("\n"));
  const step = (text) => { say(text); void link.post("/progress", text); };
  step(`page open: ${await countFrames(1000)} animation frames in 1 s, ${document.visibilityState}`);

  step("starting the engine");
  const engine = createEngine(() => new Worker("./worker.js", { type: "module" }), undefined, { media: `${location.origin}/media` });
  const contextEvents = [];
  engine.onContext((lost) => contextEvents.push(lost));
  let ready;
  try {
    ready = await within("the engine's start", 60, engine.ready);
  } catch (error) {
    lines.push(`Engine: ${/no answer/.test(error.message) ? error.message : `UNSUPPORTED: ${error.message}`}`);
    step("probing a worker of the page's own");
    lines.push(await probeWorker());
    return;
  }
  const f = ready.facts;
  lines.push(`Engine: ready. GPU: ${f.renderer}; float targets ${f.floatTargets}; max texture ${f.maxTexture}; parallel compile ${f.parallelCompile}; largest side ${ready.limits.maxSide} px.`);

  // the picture's way in: this page's PNG of the card, decoded as the engine decodes a file, against Chromium's
  step("reading the stored card");
  const card = await within("reading the stored card", 60, pixelsOf("ref-card.png")), made = { ...CARD, data: cardPixels() };
  lines.push(`The stored card read back: ${verdict(difference(card, made))} (mean ${difference(card, made).mean.toFixed(2)}).`);
  // the picture: the card's PNG as served, a file as a person's would come in
  step("fetching the card's PNG");
  const blob = await within("fetching the card's PNG", 30, fetch("ref-card.png").then((r) => r.blob()));
  step("making a PNG with a canvas");
  const canvasPng = await within("making a PNG with a canvas", 30, cardBlob()).catch(() => null);
  lines.push(`A canvas made into a PNG (canvas.toBlob, as an export might be): ${canvasPng ? `${canvasPng.size} bytes` : "the browser gave nothing"}.`);
  step("giving the engine the picture");
  let picture;
  try {
    picture = await within("the engine taking the picture", 60, engine.setPicture({ blob }));
  } catch (error) {
    lines.push(`Picture: ${error.message}.`);
    engine.dispose(); // its worker may be stuck: the probe works in one of its own
    step("probing the picture's way in");
    lines.push("", "The engine's way in for a picture, step by step in a worker of the page's own:", "", ...(await probePicture(blob)).map((l) => `- ${l}`));
    return;
  }
  lines.push(`Picture: ${picture.ok ? `taken, ${picture.width}×${picture.height}` : `REFUSED: ${picture.message}`}`, "");
  report();
  if (!picture.ok) return;

  lines.push("Each design against Chromium's result:", "", "| Design | Mean difference | Pixels off | Verdict |", "|---|---|---|---|");
  for (const c of SAFARI_CASES) {
    step(`drawing ${c.name}`);
    const r = await within(`drawing ${c.name}`, 120, engine.render(jobOf({ layers: c.layers, ...SAFARI_SIZE, pixels: true })));
    if (r.status !== "done") {
      lines.push(`| ${c.name} | – | – | ${r.status.toUpperCase()}${r.message ? `: ${r.message}` : ""} |`);
      r.still?.close();
      continue;
    }
    showFrame(canvas, r.bitmap);
    const d = difference({ width: r.width, height: r.height, data: r.pixels }, await pixelsOf(`ref-${c.name}.png`));
    lines.push(`| ${c.name} | ${d.mean.toFixed(2)} | ${(d.off * 100).toFixed(2)}% | ${verdict(d)} |`);
    report();
  }

  // a font from another origin in a worker (the same server under its other name, which the browser counts as another origin)
  step("loading a font from another origin in a worker");
  const elsewhere = `${location.protocol}//${location.hostname === "localhost" ? "127.0.0.1" : "localhost"}:${location.port}/dmmono-400.woff2`;
  lines.push("", `A font from another origin, loaded in a worker: ${(await probeFonts(elsewhere)).join("; ")}.`);
  report();

  // text blocks: the font loads in the worker (DM Mono, served beside the page as the media storage would serve it),
  // the letters are drawn, and other scripts fall back to the device's own fonts
  lines.push("", "Text blocks (red letters on the card; a box is shares of the frame, Chromium's in brackets):", "");
  const inked = (r) => {
    let n = 0;
    for (let i = 0; i < r.pixels.length; i += 4) if (r.pixels[i] > 200 && r.pixels[i + 1] < 60 && r.pixels[i + 2] < 60) n++;
    return n;
  };
  const textCases = [
    ["DM Mono over the picture", [{ text: "HH" }], "0.80 × 0.40"],
    ["Arabic", [{ text: "مرحبا", size: 0.2, width: 1 }], "1.00 × 0.20"],
    ["Cyrillic", [{ text: "Привет", size: 0.2, width: 1 }], "1.00 × 0.20"],
    ["Chinese", [{ text: "你好世界", size: 0.2, width: 1 }], "1.00 × 0.20"],
    ["a font that isn't stored here (Anton)", [{ text: "HH", font: "anton" }], "0.80 × 0.40"],
  ];
  for (const [name, texts, chromium] of textCases) {
    step(`drawing text: ${name}`);
    const r = await within(`drawing text: ${name}`, 60, engine.render(jobOf({ layers: [], texts, ...SAFARI_SIZE, pixels: true })));
    if (r.status !== "done") { lines.push(`- ${name}: ${r.status.toUpperCase()}${r.message ? `: ${r.message}` : ""}`); r.still?.close(); continue; }
    showFrame(canvas, r.bitmap);
    const box = r.texts[0] ? `${r.texts[0].width.toFixed(2)} × ${r.texts[0].height.toFixed(2)}` : "none";
    lines.push(`- ${name}: box ${box} (${chromium}); ${inked(r)} red pixels; fonts missing: ${r.missingFonts.length ? r.missingFonts.join(", ") : "none"}.`);
    report();
  }
  for (const placement of ["in", "inside"]) {
    step(`drawing text: ${placement} Duotone`);
    const r = await within(`drawing text ${placement}`, 60, engine.render(jobOf({ layers: [{ effect: "duotone" }], texts: [{ text: "HH", placement }], ...SAFARI_SIZE })));
    lines.push(`- Placed ${placement === "in" ? "In" : "Inside"} under Duotone: ${r.status}${r.message ? ` (${r.message})` : ""}.`);
    if (r.status === "done") showFrame(canvas, r.bitmap); else r.still?.close();
  }
  lines.push(`- Letter spacing on a canvas: ${typeof OffscreenCanvasRenderingContext2D !== "undefined" && "letterSpacing" in OffscreenCanvasRenderingContext2D.prototype ? "supported" : "not supported (letters keep their own spacing)"}; Intl.Segmenter: ${typeof Intl.Segmenter === "function" ? "yes" : "no"}.`);
  report();

  // exports (ticket 15): files made in the engine's worker and read back here. Safari can give null from a canvas's
  // blob and null bitmaps between threads, so each says what came back in words.
  lines.push("", "Exports: each file made in the engine's worker, read back here:", "");
  const halftone = SAFARI_CASES[0].layers;
  const decoded = async (bytes, type) => {
    try {
      const bitmap = await createImageBitmap(new Blob([bytes], { type }));
      const size = `${bitmap.width}×${bitmap.height}`;
      bitmap.close();
      return size;
    } catch (error) {
      return `unreadable (${describe(error)})`;
    }
  };
  const TYPES = { png: "image/png", jpg: "image/jpeg", webp: "image/webp" };
  for (const [width, height] of [[1536, 1024], [3840, 2560]]) {
    for (const format of ["png", "jpg", "webp"]) {
      step(`exporting ${format} at ${width}`);
      const t0 = performance.now();
      try {
        const r = await within(`exporting ${format}`, 180, engine.exportFiles({ kind: "image", quality: "full", render: jobOf({ layers: halftone, width, height }), image: { format, parts: null, credits: { software: "Inspora Image Effects, Safari check", author: null, source: null } } }));
        const ms = Math.round(performance.now() - t0);
        if (r.status !== "done") lines.push(`- ${format.toUpperCase()} ${width}×${height}: ${r.status.toUpperCase()}${r.message ? `: ${r.message}` : ""}`);
        else {
          const bytes = r.made.files[0].bytes;
          // a WebP from Safari's own encoder starts RIFF....WEBP too; the bundled encoder writes VP8 without VP8X unless metadata is added
          lines.push(`- ${format.toUpperCase()} ${width}×${height}: ${bytes.length} bytes in ${ms} ms, reads back as ${await decoded(bytes, TYPES[format])}.`);
        }
      } catch (error) {
        lines.push(`- ${format.toUpperCase()} ${width}×${height}: ${describe(error)}`);
      }
      report();
    }
  }
  step("exporting a Split for X");
  try {
    const split = await within("split", 120, engine.exportFiles({ kind: "image", quality: "full", render: jobOf({ layers: halftone, width: 1224, height: 800 }), image: { format: "png", parts: { width: 400, height: 800, lefts: [0, 412, 824] }, credits: null } }));
    lines.push(`- Split for X: ${split.status === "done" ? `${split.made.files.length} parts, ${(await Promise.all(split.made.files.map((f) => decoded(f.bytes, "image/png")))).join(", ")}` : `${split.status.toUpperCase()} ${split.message ?? ""}`}.`);
  } catch (error) {
    lines.push(`- Split for X: ${describe(error)}`);
  }
  step("exporting an SVG");
  try {
    const [layer] = jobOf({ layers: halftone, width: 1536, height: 1024 }).layers;
    const r = await within("svg", 120, engine.exportFiles({ kind: "vector", quality: "full", width: 1536, height: 1024, framing: { zoom: 1, x: 0, y: 0 }, layer, format: "svg", about: { title: "Safari check" } }));
    let shown = "not made";
    if (r.status === "done") {
      const url = URL.createObjectURL(new Blob([r.made.text], { type: "image/svg+xml" }));
      const img = new Image();
      img.src = url;
      shown = await img.decode().then(() => `${r.made.text.length} characters, opens as ${img.naturalWidth}×${img.naturalHeight}`, (error) => `${r.made.text.length} characters, but won't open (${describe(error)})`);
      URL.revokeObjectURL(url);
    }
    lines.push(`- SVG of Halftone: ${r.status === "done" ? shown : `${r.status.toUpperCase()} ${r.message ?? ""}`}.`);
  } catch (error) {
    lines.push(`- SVG: ${describe(error)}`);
  }
  step("drawing zoom clip frames");
  try {
    const r = await within("clip", 120, engine.exportFiles({ kind: "clip", quality: "full", render: jobOf({ layers: halftone, width: 2160, height: 1440 }) }));
    if (r.status !== "done") lines.push(`- Zoom clip: ${r.status.toUpperCase()} ${r.message ?? ""}`);
    else {
      const said = [];
      const t0 = performance.now();
      for (let i = 0; i < 30; i++) {
        const w = 1 - i / 60;
        const frame = await within("a clip frame", 30, engine.clipFrame({ x: (1 - w) / 2, y: (1 - w) / 2, w, h: w }, 1080, 720));
        if (!frame.bitmap) said.push(frame.message);
        else if (i === 29) showFrame(canvas, frame.bitmap);
        else frame.bitmap.close();
      }
      engine.closeClip();
      lines.push(`- Zoom clip: 30 frames of 1080×720 in ${Math.round(performance.now() - t0)} ms; ${said.length ? `${said.length} came back empty: "${said[0]}"` : "all came back"}. VideoEncoder here: ${typeof VideoEncoder === "function" ? "yes" : "no"}.`);
    }
  } catch (error) {
    lines.push(`- Zoom clip: ${describe(error)}`);
  }
  report();

  step("losing the GPU context");
  const first = SAFARI_CASES[0].layers;
  const before = await engine.render(jobOf({ layers: first, ...SAFARI_SIZE, pixels: true }));
  engine.loseContext(300);
  const during = await engine.render(jobOf({ layers: [{ effect: "focus" }], ...SAFARI_SIZE }));
  if (during.status === "done") during.bitmap.close();
  for (let waited = 0; contextEvents.length < 2 && waited < 15_000; waited += 100) await sleep(100);
  const after = await engine.render(jobOf({ layers: first, ...SAFARI_SIZE, pixels: true }));
  const same = before.status === "done" && after.status === "done" ? ` (mean difference from before: ${difference({ ...before, data: before.pixels }, { ...after, data: after.pixels }).mean.toFixed(2)})` : "";
  if (before.status === "done") before.bitmap.close();
  if (after.status === "done") showFrame(canvas, after.bitmap);
  lines.push("", `Lost context: events ${JSON.stringify(contextEvents)} (true lost, false back); a render meanwhile: ${during.status}${during.message ? ` ("${during.message}")` : ""}; the render after: ${after.status}${same}.`);
  report();

  lines.push("", "Each effect at 1536 × 1024, this Mac's GPU (not a phone's): full render, request to frame, median of 3, and the longest frame gap meanwhile.", "", "| Effect | Full ms | Frame gap ms |", "|---|---|---|");
  const size = { width: 1536, height: 1024 };
  for (const effect of EFFECTS.filter((e) => !e.unbuilt).map((e) => e.id)) {
    step(`timing ${effect}`);
    const watch = watchThread(), times = [];
    for (const t of [0.2, 0.5, 0.8]) {
      const t0 = performance.now(), r = await engine.render(jobFor([layerAt(effect, t)], size, "full"));
      if (r.status === "done") { times.push(performance.now() - t0); showFrame(canvas, r.bitmap); } else r.still?.close();
    }
    const held = watch.stop();
    lines.push(`| ${effect} | ${Math.round(median(times))} | ${Math.round(held.frameGapMs)} |`);
    report();
  }
  engine.dispose();
}

main()
  .catch((error) => { say(String(error)); lines.push("", `Stopped by an error: ${describe(error)}`); void link?.post("/error", describe(error)); })
  .finally(() => {
    if (!link) return;
    link.postNow("/results", lines.join("\n"));
    link.postNow("/done", "");
    link.stop();
    say("Done.");
  });
