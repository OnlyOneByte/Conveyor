import { afterEach, describe, expect, test } from "bun:test";
import { dbRecordJob, dbWriteWorkerHeartbeat } from "@conveyor/shared/db";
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

const recordRedisJob = (db: QueueHarness["db"], id: string) =>
  dbRecordJob(db, {
    id,
    generatorId: "gridfinity",
    printerId: "p1",
    profileId: "orca/klipper-pla-0.2",
    state: "done",
  });

const withHistory = () => {
  h = queueHarness();
  recordRedisJob(h.db, "old");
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

  test("once sqlite has started, a restart doesn't need Redis", async () => {
    const db = withHistory().db;
    expect(
      await strandedJobs("sqlite", db, { REDIS_URL: "redis://r" }, quiet, async () => 0),
    ).toBeNull();
    expect(await strandedJobs("sqlite", db, {}, quiet, never)).toBeNull();
    expect(await strandedJobs("sqlite", db, { REDIS_URL: "redis://r" }, quiet, down)).toBeNull();
  });

  test("once sqlite has started, a Redis that answers with jobs still refuses the start", async () => {
    h = queueHarness();
    const env = { REDIS_URL: "redis://r" };
    expect(await strandedJobs("sqlite", h.db, env, quiet, async () => 0)).toBeNull();
    expect(await strandedJobs("sqlite", h.db, env, quiet, async () => 3)).toContain(
      "3 job(s) are still waiting or running in the redis queue",
    );
  });
});

describe("switching sqlite to redis and back", () => {
  test("refuses the way back while the Redis-mode api left jobs in Redis", async () => {
    h = queueHarness();
    const env = { REDIS_URL: "redis://r" };
    expect(await strandedJobs("sqlite", h.db, env, quiet, async () => 0)).toBeNull();
    h.enqueue("a");
    expect(await strandedJobs("redis", h.db, env, quiet, never)).toContain(
      "1 job(s) are still waiting or running in the sqlite queue",
    );
    expect(lastQueueMode(h.db)).toBe("sqlite");
    expect(await strandedJobs("sqlite", h.db, env, quiet, async () => 2)).toContain(
      "2 job(s) are still waiting or running in the redis queue",
    );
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

  test("refuses when an earlier worker ran but no job has settled yet", async () => {
    h = queueHarness();
    dbWriteWorkerHeartbeat(h.db, "w1", { at: Date.now(), engines: {} });
    const said = await strandedJobs("sqlite", h.db, { REDIS_URL: "redis://r" }, quiet, down);
    expect(said).toContain("this install ran the redis queue before");
  });

  test("refuses when only the retention clock shows an earlier worker", async () => {
    h = queueHarness();
    h.db.run("INSERT INTO meta (key, value) VALUES ('retention:started_at', '1')");
    const said = await strandedJobs("sqlite", h.db, {}, quiet, never);
    expect(said).toContain("REDIS_URL is unset");
  });

  test("refuses when Redis jobs settled after an earlier stint on the sqlite queue", async () => {
    h = queueHarness();
    h.enqueue("a");
    h.set("a", "state = 'done'");
    h.db.run("UPDATE job_events SET at = 1");
    recordRedisJob(h.db, "later");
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
    dbWriteWorkerHeartbeat(h.db, "w1", { at: Date.now(), engines: {} });
    h.db.run("INSERT INTO meta (key, value) VALUES ('retention:started_at', '1')");
    expect(await strandedJobs("sqlite", h.db, {}, quiet, never)).toBeNull();
  });

  test("isn't taken for one when retention pruned an older job's events", async () => {
    h = queueHarness();
    h.enqueue("old");
    h.set("old", "state = 'done', updated_at = 1");
    h.db.run("DELETE FROM job_events WHERE job_id = 'old'");
    h.enqueue("new");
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
