import { afterEach, describe, expect, test } from "bun:test";
import { randomUUID } from "node:crypto";
import { Queue } from "bullmq";
import { Redis } from "ioredis";
import { dropsItsRedisKeys } from "../../shared/test/helpers/index.ts";
import { ACTIVE_JOBS_KEY, jobCancelKey, jobSnapshotKey, readRedisQueue } from "./redis-import";

const runnerUrl = process.env.REDIS_URL;
if (!runnerUrl && process.env.CI)
  throw new Error("REDIS_URL must be set in CI for the Redis import read-only test");
const ISOLATED_DB = "12";
const url = runnerUrl
  ? (() => {
      const u = new URL(runnerUrl);
      u.pathname = `/${ISOLATED_DB}`;
      return u.toString();
    })()
  : undefined;

const cleanups: (() => Promise<unknown>)[] = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

async function snapshot(redis: Redis): Promise<Map<string, string>> {
  const all = new Map<string, string>();
  for (const key of (await redis.keys("*")).sort()) {
    all.set(key, (await redis.dumpBuffer(key))?.toString("hex") ?? "");
  }
  return all;
}

describe.skipIf(!url)("reading the old Redis queue writes nothing to Redis", () => {
  test("an empty Redis stays empty", async () => {
    const redis = new Redis(url ?? "");
    cleanups.push(async () => redis.disconnect());
    expect(await redis.dbsize()).toBe(0);
    expect(await readRedisQueue(url ?? "", 3000, `test-empty-${randomUUID()}`)).toEqual([]);
    expect(await readRedisQueue(url ?? "", 3000)).toEqual([]);
    expect(await redis.dbsize()).toBe(0);
  });

  test("a queue with jobs, cancel keys, snapshots and active ids is left byte for byte", async () => {
    const redis = new Redis(url ?? "");
    const name = `test-readonly-${randomUUID()}`;
    const [waiting, canceled, gone] = [randomUUID(), randomUUID(), randomUUID()];
    const writer = new Queue(name, { connection: { url } });
    cleanups.push(async () => {
      await writer.obliterate({ force: true });
      await writer.close();
      await redis.del(jobSnapshotKey(gone), jobCancelKey(canceled));
      await redis.srem(ACTIVE_JOBS_KEY, gone);
      redis.disconnect();
    });
    await writer.add("job", { printerId: "p" }, { jobId: waiting });
    await writer.add("job", { printerId: "p" }, { jobId: canceled, delay: 60_000 });
    await redis.set(jobCancelKey(canceled), "1");
    await redis.set(
      jobSnapshotKey(gone),
      JSON.stringify({ jobId: gone, state: "printing", at: 1 }),
    );
    await redis.sadd(ACTIVE_JOBS_KEY, gone);
    const before = await snapshot(redis);

    const read = await readRedisQueue(url ?? "", 3000, name);

    expect(read.map((job) => [job.id, job.state, job.canceled]).sort()).toEqual(
      [
        [waiting, "waiting", false],
        [canceled, "delayed", true],
        [gone, "gone", false],
      ].sort(),
    );
    expect(await snapshot(redis)).toEqual(before);
  });
});

dropsItsRedisKeys(url);
