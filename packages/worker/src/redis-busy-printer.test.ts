import { afterEach, describe, expect, test } from "bun:test";
import { randomUUID } from "node:crypto";
import { type Job, Queue, Worker } from "bullmq";
import { Redis } from "ioredis";
import { dropsItsRedisKeys } from "../../shared/test/helpers/index.ts";
import { BUSY_WAIT_MESSAGE, type HoldWaitDeps, waitOutHold } from "./hold-wait";
import { printerBusy, printerLock, printerLockKey, redisLockStore } from "./printer-lock";

const url = process.env.REDIS_URL;
if (!url && process.env.CI)
  throw new Error("REDIS_URL must be set in CI for the Redis busy-printer test");

const cleanups: (() => Promise<unknown>)[] = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

describe.skipIf(!url)("a job for a printer that is busy printing (real Redis)", () => {
  test("goes back to the queue, so a job for another printer still slices", async () => {
    const redis = new Redis(url ?? "");
    cleanups.push(async () => redis.quit());
    const busy = `busy-${randomUUID()}`;
    const free = `free-${randomUUID()}`;
    await redis.set(printerLockKey(busy), "the job printing on it", "PX", 60_000);
    cleanups.push(() => redis.del(printerLockKey(busy)));

    const name = `test-busy-printer-${randomUUID()}`;
    const queue = new Queue<{ printerId: string }>(name, { connection: { url } });
    cleanups.push(async () => {
      await queue.obliterate({ force: true });
      await queue.close();
    });
    const lock = printerLock(redisLockStore(redis), { held: () => null, log: () => {} });
    const shown: string[] = [];
    const deps: HoldWaitDeps = {
      held: () => null,
      busy: printerBusy(redis),
      canceled: async () => false,
      settleCanceled: async () => {},
      shownAs: async () => undefined,
      showQueued: async (_jobId, message) => {
        shown.push(message);
      },
      delayed: () => queue.getDelayed(),
      printerOf: (job) => String(Reflect.get(Object(job.data), "printerId")),
    };
    let freeSliced = () => {};
    const sliced = new Promise<void>((resolve) => {
      freeSliced = resolve;
    });
    const stop = new AbortController();
    const worker = new Worker<{ printerId: string }>(
      name,
      async (job: Job<{ printerId: string }>, token) => {
        const { printerId } = job.data;
        await waitOutHold(job, token, printerId, deps);
        if (printerId === free) return freeSliced();
        const held = await lock.acquire(printerId, stop.signal);
        await held.release();
      },
      { connection: { url }, concurrency: 1 },
    );
    cleanups.push(async () => {
      stop.abort();
      await worker.close(true);
    });

    await queue.add("job", { printerId: busy }, { jobId: `to-busy-${randomUUID()}` });
    await queue.add("job", { printerId: free }, { jobId: `to-free-${randomUUID()}` });
    await sliced;
    expect(shown).toContain(BUSY_WAIT_MESSAGE);
  });
});

dropsItsRedisKeys();
