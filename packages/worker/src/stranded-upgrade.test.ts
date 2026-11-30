import { afterEach, describe, expect, test } from "bun:test";
import { dbRecordJob } from "@conveyor/shared/db";
import { type QueueHarness, queueHarness } from "../../shared/test/helpers/index.ts";
import { lastQueueMode, strandedJobs } from "./stranded";

let h: QueueHarness | undefined;
afterEach(() => h?.close());

const never = async () => {
  throw new Error("Redis was asked");
};
const down = async () => {
  throw new Error("getaddrinfo ENOTFOUND redis");
};
const quiet = () => {};

const withHistory = () => {
  h = queueHarness();
  dbRecordJob(h.db, {
    id: "old",
    generatorId: "gridfinity",
    printerId: "p1",
    profileId: "orca/klipper-pla-0.2",
    state: "done",
  });
  return h;
};

describe("the queue mode the worker last ran", () => {
  test("is recorded after each start that passes, and not after a refusal", async () => {
    h = queueHarness();
    expect(lastQueueMode(h.db)).toBeNull();
    expect(await strandedJobs("redis", h.db, {}, quiet, never)).toBeNull();
    expect(lastQueueMode(h.db)).toBe("redis");
    const env = { REDIS_URL: "redis://r" };
    expect(await strandedJobs("sqlite", h.db, env, quiet, async () => 2)).toContain("2 job(s)");
    expect(lastQueueMode(h.db)).toBe("redis");
    expect(await strandedJobs("sqlite", h.db, env, quiet, async () => 0)).toBeNull();
    expect(lastQueueMode(h.db)).toBe("sqlite");
  });

  test("once sqlite has started, a restart doesn't ask Redis again", async () => {
    const db = withHistory().db;
    expect(
      await strandedJobs("sqlite", db, { REDIS_URL: "redis://r" }, quiet, async () => 0),
    ).toBeNull();
    expect(await strandedJobs("sqlite", db, {}, quiet, never)).toBeNull();
    expect(await strandedJobs("sqlite", db, { REDIS_URL: "redis://r" }, quiet, down)).toBeNull();
  });
});

describe("upgrading an install that ran the redis queue", () => {
  test("refuses while Redis can't be reached, saying how to check it", async () => {
    const db = withHistory().db;
    const warned: string[] = [];
    const said = await strandedJobs(
      "sqlite",
      db,
      { REDIS_URL: "redis://r" },
      (m) => warned.push(m),
      down,
    );
    expect(said).toContain("this install ran the redis queue before");
    expect(said).toContain("Redis can't be reached (getaddrinfo ENOTFOUND redis)");
    expect(said).toContain("docker compose --profile redis up -d");
    expect(warned).toEqual([]);
    expect(lastQueueMode(db)).toBeNull();
  });

  test("refuses with no REDIS_URL to check", async () => {
    const said = await strandedJobs("sqlite", withHistory().db, {}, quiet, never);
    expect(said).toContain("REDIS_URL is unset");
  });

  test("counts a database marked redis as one that ran it, even with no history", async () => {
    h = queueHarness();
    expect(await strandedJobs("redis", h.db, {}, quiet, never)).toBeNull();
    const said = await strandedJobs("sqlite", h.db, { REDIS_URL: "redis://r" }, quiet, down);
    expect(said).toContain("this install ran the redis queue before");
  });

  test("starts once Redis answers with nothing waiting", async () => {
    const db = withHistory().db;
    expect(
      await strandedJobs("sqlite", db, { REDIS_URL: "redis://r" }, quiet, async () => 0),
    ).toBeNull();
    expect(lastQueueMode(db)).toBe("sqlite");
  });
});

describe("an install that already ran the sqlite queue, from before the marker", () => {
  test("isn't taken for a redis install, so it starts without Redis", async () => {
    h = queueHarness();
    h.enqueue("a");
    h.set("a", "state = 'done'");
    expect(await strandedJobs("sqlite", h.db, {}, quiet, never)).toBeNull();
  });
});

describe("a fresh install", () => {
  test("starts with a warning when the Redis that compose names isn't running", async () => {
    h = queueHarness();
    const warned: string[] = [];
    expect(
      await strandedJobs("sqlite", h.db, { REDIS_URL: "redis://r" }, (m) => warned.push(m), down),
    ).toBeNull();
    expect(warned).toEqual([expect.stringContaining("starting anyway")]);
    expect(lastQueueMode(h.db)).toBe("sqlite");
  });
});
