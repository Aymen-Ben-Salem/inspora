import type { ExportRequest, FromWorker, RenderJob, ToWorker } from "./protocol";
import { failureMessage, RenderError } from "./errors";
import { createRuntime, type Runtime } from "./runtime";

// The engine's worker: messages in, the runtime, messages out. Started by client.ts.

// typed by hand: the webworker lib would change the DOM types of every other file in the program
type WorkerScope = { postMessage(message: unknown, transfer?: Transferable[]): void; onmessage: ((event: MessageEvent<ToWorker>) => void) | null };
const scope = self as unknown as WorkerScope;
const send = (message: FromWorker, transfer: Transferable[] = []) => scope.postMessage(message, transfer);
const ids = new WeakMap<RenderJob | ExportRequest, number>();
let runtime: Runtime | null = null;
let unsupported = "";
const waiting: ToWorker[] = [];

function start(message: Extract<ToWorker, { type: "init" }>) {
  try {
    if (typeof OffscreenCanvas === "undefined") throw new RenderError("This browser can’t run Image Effects: it can’t draw off the page.");
    runtime = createRuntime(
      new OffscreenCanvas(1, 1),
      message.hints,
      {
        onContext: (lost) => send({ type: "context", lost }),
        onProgress: (job, value) => send({ type: "progress", id: ids.get(job) ?? 0, value }),
        onRedraw: () => send({ type: "redraw" }),
      },
      undefined,
      { media: message.media ?? "" },
    );
    send({ type: "ready", facts: runtime.facts(), limits: runtime.limits });
  } catch (error) {
    unsupported = error instanceof RenderError ? error.message : "This browser can’t run Image Effects.";
    send({ type: "unsupported", message: unsupported });
  }
}

async function handle(message: ToWorker) {
  switch (message.type) {
    case "init":
      return start(message);
    case "picture": {
      const result = runtime ? await runtime.setPicture(message.source) : { ok: false as const, code: "unloadable" as const, message: unsupported };
      return send({ type: "picture", id: message.id, result });
    }
    case "render": {
      if (!runtime) return send({ type: "rendered", id: message.id, result: { status: "failed", message: unsupported } });
      ids.set(message.job, message.id);
      const result = await runtime.render(message.job);
      const transfer: Transferable[] = result.status === "done" ? [result.bitmap, ...(result.pixels ? [result.pixels.buffer] : [])] : result.status === "failed" && result.still ? [result.still] : [];
      return send({ type: "rendered", id: message.id, result }, transfer);
    }
    case "export": {
      if (!runtime) return send({ type: "exported", id: message.id, result: { status: "failed", message: unsupported } });
      ids.set(message.request, message.id);
      const result = await runtime.exportFiles(message.request);
      const transfer = result.status === "done" && result.made.kind === "image" ? result.made.files.map((f) => f.bytes.buffer) : [];
      return send({ type: "exported", id: message.id, result }, transfer);
    }
    case "clip-frame": {
      const frame = runtime ? await runtime.clipFrame(message.view, message.width, message.height) : { bitmap: null, message: unsupported };
      return send({ type: "clip-frame", id: message.id, frame }, frame.bitmap ? [frame.bitmap] : []);
    }
    case "clip-close":
      return runtime?.closeClip();
    case "cancel":
      return runtime?.cancel();
    case "lose-context":
      return runtime?.loseContext(message.restoreAfter);
  }
}

/** A call that failed where nothing expected it still gets its answer, so the page never waits on it for ever. */
function answerFailed(message: ToWorker, error: unknown) {
  if (message.type === "render") return send({ type: "rendered", id: message.id, result: { status: "failed", message: failureMessage(error) } });
  if (message.type === "export") return send({ type: "exported", id: message.id, result: { status: "failed", message: failureMessage(error) } });
  if (message.type === "clip-frame") return send({ type: "clip-frame", id: message.id, frame: { bitmap: null, message: failureMessage(error) } });
  if (message.type !== "picture") return console.error("Image Effects:", error);
  console.error("Image Effects couldn’t take a picture:", error);
  send({ type: "picture", id: message.id, result: { ok: false, code: "unloadable", message: "This picture couldn’t be loaded. Try another file." } });
}

scope.onmessage = (event) => {
  const message = event.data;
  if (message.type === "init") {
    start(message);
    for (const m of waiting.splice(0)) handle(m).catch((error: unknown) => answerFailed(m, error));
    return;
  }
  if (!runtime && !unsupported) waiting.push(message); // before init: kept for it
  else handle(message).catch((error: unknown) => answerFailed(message, error)); // straight in, so the scheduler sees the newest request while one is drawing
};
