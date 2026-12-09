// The engine's scheduler: one render at a time, and the newest request wins. While a control is dragged the page asks
// for drafts; a draft already drawing finishes (showing it beats showing nothing while the hand moves), and of the
// requests that came in meanwhile only the newest is drawn next. A full render is dropped as soon as a newer request
// comes in, at its next checkpoint, and a slow one reports its progress there and can be cancelled.

export type Quality = "draft" | "full";

/** A draft's size: about half the full render's (ADR 0001). */
export const draftSize = (full: { readonly width: number; readonly height: number }) => ({ width: Math.max(1, Math.round(full.width / 2)), height: Math.max(1, Math.round(full.height / 2)) });

export type Outcome<R> = { status: "done"; result: R } | { status: "superseded" } | { status: "cancelled" } | { status: "failed"; error: unknown };

/** What a render is given to cooperate: it calls checkpoint between steps, which stops it once it is dropped. */
export interface Control {
  /** Lets messages in (so a newer request or a cancel can arrive), then throws if the render was dropped. */
  checkpoint(progress?: number): Promise<void>;
  readonly stopped: boolean;
}

class Stopped extends Error {
  constructor(readonly reason: "superseded" | "cancelled") {
    super(`render ${reason}`);
  }
}

/** Yields to the event loop without a timer's clamp: a message to ourselves. */
function messageYield(): () => Promise<void> {
  if (typeof MessageChannel === "undefined") return () => new Promise((resolve) => setTimeout(resolve, 0));
  const channel = new MessageChannel(), queue: (() => void)[] = [];
  channel.port1.onmessage = () => queue.shift()?.();
  return () => new Promise<void>((resolve) => {
    queue.push(resolve);
    channel.port2.postMessage(0);
  });
}

type Options<J, R> = {
  /** How a checkpoint lets messages in; tests pass a plain microtask. */
  yieldTask?: () => Promise<void>;
  onProgress?: (job: J, value: number) => void;
  /** Gives back what a render made when its result is dropped (a bitmap, say). */
  discard?: (result: R) => void;
};

export function createScheduler<J extends { quality: Quality }, R>(run: (job: J, control: Control) => Promise<R>, options: Options<J, R> = {}) {
  type Entry = { job: J; resolve: (outcome: Outcome<R>) => void; stop: "superseded" | "cancelled" | null };
  const yieldTask = options.yieldTask ?? messageYield();
  let running: Entry | null = null;
  let pending: Entry | null = null;

  const settle = (entry: Entry, outcome: Outcome<R>) => {
    running = null;
    entry.resolve(outcome);
    const next = pending;
    pending = null;
    if (next) start(next);
  };

  const start = (entry: Entry) => {
    running = entry;
    const control: Control = {
      get stopped() {
        return entry.stop !== null;
      },
      async checkpoint(progress) {
        await yieldTask();
        if (entry.stop) throw new Stopped(entry.stop);
        if (progress !== undefined) options.onProgress?.(entry.job, progress);
      },
    };
    run(entry.job, control).then(
      (result) => {
        if (!entry.stop) return settle(entry, { status: "done", result });
        options.discard?.(result); // finished after it was dropped: never shown
        settle(entry, { status: entry.stop });
      },
      (error: unknown) => settle(entry, error instanceof Stopped ? { status: error.reason } : entry.stop ? { status: entry.stop } : { status: "failed", error }),
    );
  };

  return {
    /** Asks for a render; the promise tells how it ended. */
    request(job: J): Promise<Outcome<R>> {
      return new Promise((resolve) => {
        const entry: Entry = { job, resolve, stop: null };
        if (!running) return start(entry);
        pending?.resolve({ status: "superseded" });
        pending = entry;
        if (running.job.quality === "full" && !running.stop) running.stop = "superseded";
      });
    },
    /** Stops the render in progress at its next checkpoint, and drops the one waiting. */
    cancel() {
      pending?.resolve({ status: "cancelled" });
      pending = null;
      if (running) running.stop = "cancelled";
    },
    busy: () => running !== null,
  };
}
