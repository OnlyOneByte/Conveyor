import { afterEach, describe, expect, test } from "bun:test";
import { randomUUID } from "node:crypto";
import { JOB_QUEUE } from "@conveyor/shared";
import { Queue } from "bullmq";
import {
  dropsItsRedisKeys,
  type QueueHarness,
  queueHarness,
} from "../../shared/test/helpers/index.ts";
import { countRedisJobs, strandedJobs } from "./stranded";

const url = process.env.REDIS_URL;
if (!url && process.env.CI)
  throw new Error("REDIS_URL must be set in CI for the stranded-job tests");
dropsItsRedisKeys(url);

let h: QueueHarness | undefined;
afterEach(() => h?.close());

const never = async () => {
  throw new Error("Redis was asked");
};

describe("starting the worker in redis mode", () => {
  test("refuses while the sqlite queue still holds a job, naming the count and the way back", async () => {
    h = queueHarness();
    h.enqueue("a");
    h.enqueue("b");
    h.enqueue("c");
    h.set("c", "state = 'done'");
    const said = await strandedJobs("redis", h.db, {}, () => {}, never);
    expect(said).toContain("2 job(s) are still waiting or running in the sqlite queue");
    expect(said).toContain("Set CONVEYOR_QUEUE=sqlite again");
  });

  test("starts when every sqlite job has settled", async () => {
    h = queueHarness();
    h.enqueue("a");
    h.set("a", "state = 'canceled'");
    expect(await strandedJobs("redis", h.db, {}, () => {}, never)).toBeNull();
  });
});

describe("starting the worker in sqlite mode", () => {
  test("refuses while Redis still holds jobs for the old queue", async () => {
    h = queueHarness();
    const said = await strandedJobs(
      "sqlite",
      h.db,
      { REDIS_URL: "redis://r" },
      () => {},
      async () => 3,
    );
    expect(said).toContain("3 job(s) are still waiting or running in the redis queue");
    expect(said).toContain("Set CONVEYOR_QUEUE=redis again");
  });

  test("starts with no REDIS_URL without asking Redis, and with an empty Redis queue", async () => {
    h = queueHarness();
    const warned: string[] = [];
    expect(await strandedJobs("sqlite", h.db, {}, (m) => warned.push(m), never)).toBeNull();
    expect(warned).toEqual([]);
    expect(
      await strandedJobs(
        "sqlite",
        h.db,
        { REDIS_URL: "redis://r" },
        () => {},
        async () => 0,
      ),
    ).toBeNull();
  });

  test("starts with a warning when Redis can't be reached, since the sqlite queue doesn't need it", async () => {
    h = queueHarness();
    const warned: string[] = [];
    const said = await strandedJobs(
      "sqlite",
      h.db,
      { REDIS_URL: "redis://r" },
      (m) => warned.push(m),
      never,
    );
    expect(said).toBeNull();
    expect(warned).toEqual([
      expect.stringContaining("couldn't check Redis for jobs left in the redis queue"),
    ]);
  });
});

describe("countRedisJobs", () => {
  test("gives up on an unreachable Redis within its time limit", async () => {
    const outcome = await countRedisJobs("redis://127.0.0.1:1", 500).then(
      (n) => `counted ${n}`,
      () => "refused",
    );
    expect(outcome).toBe("refused");
  });

  test.skipIf(!url)("counts the jobs still waiting in the BullMQ queue (real Redis)", async () => {
    const queue = new Queue(JOB_QUEUE, { connection: { url } });
    const ids = [randomUUID(), randomUUID()];
    try {
      const before = await countRedisJobs(String(url), 3000);
      for (const jobId of ids) await queue.add("job", {}, { jobId });
      expect(await countRedisJobs(String(url), 3000)).toBe(before + 2);
    } finally {
      for (const jobId of ids) await queue.remove(jobId);
      await queue.close();
    }
  });
});
