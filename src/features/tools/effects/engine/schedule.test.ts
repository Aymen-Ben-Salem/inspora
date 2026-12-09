import { describe, expect, it } from "vitest";
import { type Control, createScheduler, type Outcome } from "./schedule";

type Job = { name: string; quality: "draft" | "full"; steps?: number; fail?: boolean };

/** A fake renderer: each job takes a number of steps, each a checkpoint the test releases by hand. */
function harness() {
  const log: string[] = [];
  const waiting: (() => void)[] = [];
  const step = () => new Promise<void>((resolve) => waiting.push(resolve));
  const scheduler = createScheduler<Job, string>(
    async (job: Job, control: Control) => {
      log.push(`start ${job.name}`);
      for (let i = 0; i < (job.steps ?? 1); i++) {
        await step();
        await control.checkpoint((i + 1) / (job.steps ?? 1));
      }
      if (job.fail) throw new Error(`${job.name} broke`);
      log.push(`end ${job.name}`);
      return `picture of ${job.name}`;
    },
    { yieldTask: () => Promise.resolve(), onProgress: (job, value) => log.push(`${job.name} ${Math.round(value * 100)}%`) },
  );
  /** Releases the step the running job waits on, and lets everything it sets off settle. */
  const advance = async () => {
    waiting.shift()?.();
    for (let i = 0; i < 10; i++) await Promise.resolve();
  };
  return { log, scheduler, advance };
}

const status = (o: Outcome<string>) => (o.status === "done" ? o.result : o.status);

describe("the scheduler", () => {
  it("draws a draft, then the full picture after it", async () => {
    const { scheduler, advance } = harness();
    const draft = scheduler.request({ name: "d1", quality: "draft" });
    await advance();
    const full = scheduler.request({ name: "f1", quality: "full" });
    await advance();
    expect(status(await draft)).toBe("picture of d1");
    expect(status(await full)).toBe("picture of f1");
  });

  it("keeps one render at a time while a slider moves, and the newest value wins", async () => {
    const { scheduler, advance, log } = harness();
    const a = scheduler.request({ name: "a", quality: "draft" });
    const b = scheduler.request({ name: "b", quality: "draft" });
    const c = scheduler.request({ name: "c", quality: "draft" });
    // a draft already drawing finishes: showing it beats showing nothing while the hand moves
    expect(scheduler.busy()).toBe(true);
    await advance();
    await advance();
    expect(status(await a)).toBe("picture of a");
    expect(status(await b)).toBe("superseded");
    expect(status(await c)).toBe("picture of c");
    expect(log.filter((l) => l.startsWith("start"))).toEqual(["start a", "start c"]);
  });

  it("drops a full render as soon as a newer one is asked for", async () => {
    const { scheduler, advance, log } = harness();
    const full = scheduler.request({ name: "full", quality: "full", steps: 5 });
    await advance();
    const next = scheduler.request({ name: "next", quality: "draft" });
    await advance(); // the full render reaches its next checkpoint and stops there
    expect(status(await full)).toBe("superseded");
    await advance();
    expect(status(await next)).toBe("picture of next");
    expect(log).not.toContain("end full");
  });

  it("cancels the render in progress and the one waiting", async () => {
    const { scheduler, advance, log } = harness();
    const slow = scheduler.request({ name: "slow", quality: "full", steps: 10 });
    await advance();
    const waiting = scheduler.request({ name: "waiting", quality: "full" });
    scheduler.cancel();
    expect(status(await waiting)).toBe("cancelled");
    await advance();
    expect(status(await slow)).toBe("cancelled");
    expect(log).not.toContain("start waiting");
    expect(scheduler.busy()).toBe(false);
  });

  it("reports progress for a slow render", async () => {
    const { scheduler, advance, log } = harness();
    const job = scheduler.request({ name: "export", quality: "full", steps: 4 });
    for (let i = 0; i < 4; i++) await advance();
    await job;
    expect(log.filter((l) => l.startsWith("export"))).toEqual(["export 25%", "export 50%", "export 75%", "export 100%"]);
  });

  it("gives a failure as a result, and goes on to the next render", async () => {
    const { scheduler, advance } = harness();
    const broken = scheduler.request({ name: "broken", quality: "full", fail: true });
    await advance();
    const after = scheduler.request({ name: "after", quality: "draft" });
    await advance();
    const outcome = await broken;
    expect(outcome.status).toBe("failed");
    expect(outcome.status === "failed" && String(outcome.error)).toMatch(/broken broke/);
    expect(status(await after)).toBe("picture of after");
  });
});
