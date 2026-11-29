import { afterEach, describe, expect, test } from "bun:test";
import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { mkdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Redis } from "ioredis";
import { type RedisWorker, type RedisWorkerDeps, startRedisWorker } from "./index";

const url = process.env.REDIS_URL;
const opened: Redis[] = [];
let running: RedisWorker | undefined;
let dir = "";

afterEach(async () => {
  await running?.stop();
  running = undefined;
  for (const client of opened.splice(0)) client.disconnect();
  if (dir) rmSync(dir, { recursive: true, force: true });
  dir = "";
});

describe("WORKER_CONCURRENCY on the Redis queue", () => {
  test("a bad value throws, naming it, before any Redis connection is made", () => {
    let connects = 0;
    const deps: RedisWorkerDeps = {
      connect: () => {
        connects++;
        throw new Error("connect was called");
      },
      makeDir: async () => undefined,
      queue: "unused",
    };
    for (const raw of ["0", "two", "-1", "1.5"]) {
      expect(() => startRedisWorker({ WORKER_CONCURRENCY: raw }, deps)).toThrow(
        `WORKER_CONCURRENCY must be a positive integer, got ${raw}`,
      );
    }
    expect(connects).toBe(0);
  });

  test.skipIf(!url)(
    "an empty value runs 2 jobs at once, as Compose passes it (real Redis)",
    async () => {
      for (const [raw, expected] of [
        ["", 2],
        ["5", 5],
      ] satisfies [string, number][]) {
        dir = mkdtempSync(join(tmpdir(), "conveyor-redis-concurrency-"));
        const deps: RedisWorkerDeps = {
          connect: (target, options) => {
            const client = new Redis(target, options ?? {});
            opened.push(client);
            return client;
          },
          makeDir: (path) => mkdir(path, { recursive: true }),
          queue: `test-redis-concurrency-${randomUUID()}`,
        };
        const env = {
          REDIS_URL: url,
          DB_PATH: join(dir, "conveyor.db"),
          DATA_DIR: dir,
          WORKER_CONCURRENCY: raw,
        };
        running = startRedisWorker(env, deps);
        expect(running.worker.concurrency).toBe(expected);
        await running.stop();
        running = undefined;
        for (const client of opened.splice(0)) client.disconnect();
        rmSync(dir, { recursive: true, force: true });
      }
    },
  );
});
