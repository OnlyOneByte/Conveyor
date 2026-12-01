import type { Database } from "bun:sqlite";
import { afterEach, describe, expect, test } from "bun:test";
import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { dbGetJob, dbRecordJob, openDb } from "@conveyor/shared/db";
import { claimJob, printerHoldReason } from "@conveyor/shared/queue";
import { Queue, Worker } from "bullmq";
import { Redis } from "ioredis";
import { dropsItsRedisKeys } from "../../shared/test/helpers/index.ts";
import {
  ACTIVE_JOBS_KEY,
  IMPORT_HOLD_REASON,
  jobCancelKey,
  jobSnapshotKey,
  moveRedisQueue,
  ORPHAN_REASON,
  REDIS_IMPORT_KEY,
  type ReadRedis,
  readRedisQueue,
  UNREADABLE_REASON,
} from "./redis-import";

const runnerUrl = process.env.REDIS_URL;
if (!runnerUrl && process.env.CI)
  throw new Error("REDIS_URL must be set in CI for the Redis import test");
const ISOLATED_DB = "13";
const url = runnerUrl
  ? (() => {
      const u = new URL(runnerUrl);
      u.pathname = `/${ISOLATED_DB}`;
      return u.toString();
    })()
  : undefined;

const request = (printerId: string) => ({
  generator: { id: "gridfinity", params: { gridX: 1, gridY: 1, heightUnits: 3 } },
  printerId,
  profileId: "orca/klipper-pla-0.2",
});

const cleanups: (() => Promise<unknown> | unknown)[] = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

function database(): Database {
  const dir = mkdtempSync(join(tmpdir(), "conveyor-redis-import-"));
  const db = openDb(join(dir, "conveyor.db"));
  cleanups.push(() => {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  });
  return db;
}

const said = () => {
  const lines: string[] = [];
  return { lines, log: { info: (m: string) => lines.push(m), warn: (m: string) => lines.push(m) } };
};

const metaOf = (db: Database, key: string) =>
  db.query<{ value: string }, [string]>("SELECT value FROM meta WHERE key = ?").get(key)?.value;

const markRanRedis = (db: Database) =>
  db.prepare("INSERT OR REPLACE INTO meta (key, value) VALUES ('queue_mode', 'redis')").run();

describe.skipIf(!url)("moving a real Redis queue to SQLite on the first start", () => {
  test("moves each unsettled job by its state, keeps their order, and records it once", async () => {
    const redis = new Redis(url ?? "");
    const name = `test-redis-import-${randomUUID()}`;
    const queue = new Queue(name, { connection: { url } });
    const ids = {
      first: randomUUID(),
      priority: randomUUID(),
      held: randomUUID(),
      canceled: randomUUID(),
      unreadable: randomUUID(),
      printing: randomUUID(),
      slicing: randomUUID(),
      gone: randomUUID(),
      known: randomUUID(),
      paused: randomUUID(),
    };
    cleanups.push(async () => {
      await queue.obliterate({ force: true });
      await queue.close();
      const all = Object.values(ids);
      await redis.del(...all.map(jobSnapshotKey), ...all.map(jobCancelKey));
      await redis.srem(ACTIVE_JOBS_KEY, ...all);
      redis.disconnect();
    });
    const at = 1_700_000_000_000;
    for (const [id, state, stage] of [
      [ids.printing, "printing", "transport"],
      [ids.slicing, "slicing", "slicer"],
    ] as const) {
      await queue.add("job", request(stage === "transport" ? "klipper-garage" : "elegoo-1"), {
        jobId: id,
        timestamp: at,
      });
      await redis.set(jobSnapshotKey(id), JSON.stringify({ jobId: id, state, stage, at }));
      await redis.sadd(ACTIVE_JOBS_KEY, id);
    }
    const started: string[] = [];
    let bothStarted = () => {};
    const running = new Promise<void>((resolve) => {
      bothStarted = resolve;
    });
    const worker = new Worker(
      name,
      async (job) => {
        started.push(job.id ?? "");
        if (started.length === 2) bothStarted();
        await new Promise(() => {});
      },
      { connection: { url }, concurrency: 2 },
    );
    await running;
    await worker.close(true);

    await queue.add("job", request("klipper-garage"), { jobId: ids.first, timestamp: at + 1 });
    await queue.add("job", request("klipper-garage"), {
      jobId: ids.priority,
      priority: 1,
      timestamp: at + 2,
    });
    await queue.add("job", request("elegoo-1"), {
      jobId: ids.held,
      delay: 60_000,
      timestamp: at + 3,
    });
    await queue.add("job", request("klipper-garage"), { jobId: ids.canceled, timestamp: at + 4 });
    await redis.set(jobCancelKey(ids.canceled), "1");
    await queue.add("job", { printerId: "nobody" }, { jobId: ids.unreadable, timestamp: at + 5 });
    await queue.add("job", request("klipper-garage"), { jobId: ids.known, timestamp: at + 6 });

    await redis.sadd(ACTIVE_JOBS_KEY, ids.gone);
    await redis.set(
      jobSnapshotKey(ids.gone),
      JSON.stringify({ jobId: ids.gone, state: "transferring", stage: "transport", at }),
    );
    await queue.pause();
    await queue.add("job", request("elegoo-1"), { jobId: ids.paused, timestamp: at + 7 });

    const db = database();
    dbRecordJob(db, {
      id: ids.known,
      generatorId: "gridfinity",
      printerId: "klipper-garage",
      profileId: "orca/klipper-pla-0.2",
      state: "done",
    });
    db.prepare(
      "UPDATE printers SET hold_job_id = 'earlier', hold_reason = 'may have started', hold_at = 1 WHERE id = 'elegoo-1'",
    ).run();
    markRanRedis(db);
    const read: ReadRedis = (target, ms) => readRedisQueue(target, ms, name);
    const { lines, log } = said();

    expect(await moveRedisQueue(db, { REDIS_URL: url }, log, read, () => at + 100)).toBeNull();

    const stateOf = (id: string) => dbGetJob(db, id);
    expect(started.sort()).toEqual([ids.printing, ids.slicing].sort());
    expect([ids.first, ids.priority, ids.held, ids.paused].map((id) => stateOf(id)?.state)).toEqual(
      ["queued", "queued", "queued", "queued"],
    );
    expect(stateOf(ids.canceled)?.state).toBe("canceled");
    expect(stateOf(ids.unreadable)).toMatchObject({
      state: "failed",
      error: { reason: UNREADABLE_REASON },
    });
    expect(stateOf(ids.printing)).toMatchObject({
      state: "failed",
      error: { stage: "transport", reason: ORPHAN_REASON },
    });
    expect(stateOf(ids.slicing)).toMatchObject({
      state: "failed",
      error: { stage: "slicer", reason: ORPHAN_REASON },
    });
    expect(stateOf(ids.gone)).toMatchObject({
      state: "failed",
      error: { stage: "transport", reason: ORPHAN_REASON },
    });
    expect(stateOf(ids.known)?.state).toBe("done");
    expect(printerHoldReason(db, "klipper-garage")).toBe(IMPORT_HOLD_REASON);
    expect(printerHoldReason(db, "elegoo-1")).toBe("may have started");
    expect(lines).toEqual([
      "moved the Redis queue to SQLite: 4 queued, 1 canceled, 4 failed (1 printer(s) held), 1 already in SQLite",
    ]);
    expect(JSON.parse(metaOf(db, REDIS_IMPORT_KEY) ?? "{}")).toMatchObject({
      queued: 4,
      failed: 4,
    });
    expect(metaOf(db, "queue_mode")).toBe("sqlite");

    const created = db
      .query<{ id: string }, []>("SELECT id FROM jobs WHERE state = 'queued' ORDER BY created_at")
      .all()
      .map((row) => row.id);
    expect(created).toEqual([ids.first, ids.priority, ids.held, ids.paused]);
    db.prepare("UPDATE printers SET hold_job_id = NULL WHERE id = 'klipper-garage'").run();
    const claimed = claimJob(db, "w", {
      leaseMs: 30_000,
      backoffBaseMs: 5_000,
      now: () => at + 200,
    });
    expect(claimed?.lease.jobId).toBe(ids.first);

    const again = said();
    expect(await moveRedisQueue(db, { REDIS_URL: url }, again.log, read)).toBeNull();
    expect(again.lines).toEqual([]);
  });
});

dropsItsRedisKeys(url);
