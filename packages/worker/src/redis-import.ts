import type { Database } from "bun:sqlite";
import {
  type JobRequest,
  type JobStatusEvent,
  jobRequestSchema,
  parseStatusEvent,
} from "@conveyor/shared";
import { dbRecordJob, dbReleaseRetry, queuedCancelRecord } from "@conveyor/shared/db";
import { appendEvent, DEFAULT_TIMING, enqueueJob, holdPrinter } from "@conveyor/shared/queue";
import { type JobType, Queue } from "bullmq";
import { Redis } from "ioredis";

export const JOB_QUEUE = "conveyor-jobs";
export const ACTIVE_JOBS_KEY = "jobs:active";
export const jobSnapshotKey = (jobId: string) => `job:${jobId}`;
export const jobCancelKey = (jobId: string) => `job:${jobId}:cancel`;
export const REDIS_CHECK_MS = 3000;
export const REDIS_IMPORT_KEY = "redis_imported_at";
export const ORPHAN_REASON =
  "the worker stopped before recording how this job ended; check the printer before you retry";
export const UNREADABLE_REASON =
  "its request couldn't be read when the Redis queue was moved to SQLite";
export const IMPORT_HOLD_REASON =
  "the worker stopped while this job was sending to or printing on this printer, before the Redis queue was moved to SQLite; check the printer before releasing it";
const MIGRATION = "docs/self-hosting.md#upgrading-to-the-release-that-retires-the-redis-queue";
const UNSETTLED: JobType[] = ["waiting", "prioritized", "delayed", "waiting-children", "active"];
const SENT = new Set(["transferring", "printing"]);

export interface RedisJob {
  id: string;
  state: string;
  data: unknown;
  timestamp: number;
  canceled: boolean;
  snapshot?: JobStatusEvent;
}

export type ReadRedis = (url: string, timeoutMs: number) => Promise<RedisJob[]>;

export interface ImportCounts {
  queued: number;
  canceled: number;
  failed: number;
  held: number;
  skipped: number;
  released: number;
}

function within<T>(work: Promise<T>, timeoutMs: number): Promise<T> {
  const timer = AbortSignal.timeout(timeoutMs);
  return Promise.race([
    work,
    new Promise<never>((_, reject) => timer.addEventListener("abort", () => reject(timer.reason))),
  ]);
}

export async function readRedisQueue(
  url: string,
  timeoutMs: number,
  name: string = JOB_QUEUE,
): Promise<RedisJob[]> {
  const connection = new Redis(url, {
    connectTimeout: timeoutMs,
    maxRetriesPerRequest: 0,
    retryStrategy: () => null,
  });
  connection.on("error", () => {});
  const queue = new Queue(name, { connection, skipMetasUpdate: true });
  queue.on("error", () => {});
  const about = async (id: string, state: string, data: unknown, timestamp: number) => ({
    id,
    state,
    data,
    timestamp,
    canceled: (await connection.exists(jobCancelKey(id))) === 1,
    snapshot: parseStatusEvent(await connection.get(jobSnapshotKey(id))),
  });
  try {
    await within(queue.waitUntilReady(), timeoutMs);
    const read: RedisJob[] = [];
    for (const job of await queue.getJobs(UNSETTLED)) {
      if (!job?.id || read.some((seen) => seen.id === job.id)) continue;
      read.push(await about(job.id, await job.getState(), job.data, job.timestamp));
    }
    for (const id of await connection.smembers(ACTIVE_JOBS_KEY)) {
      if (read.some((seen) => seen.id === id)) continue;
      const job = await queue.getJob(id);
      read.push(await about(id, "gone", job?.data, job?.timestamp ?? 0));
    }
    return read;
  } finally {
    await queue.close().catch(() => {});
    connection.disconnect();
  }
}

const MODE_KEY = "queue_mode";

const meta = (db: Database, key: string) =>
  db.query<{ value: string }, [string]>("SELECT value FROM meta WHERE key = ?").get(key)?.value;

const ranRedisBefore = (db: Database) =>
  meta(db, MODE_KEY) === "redis" ||
  (meta(db, MODE_KEY) === undefined &&
    db
      .query(
        `SELECT 1 WHERE EXISTS (
          SELECT 1 FROM jobs WHERE state IN ('done', 'failed', 'canceled')
            AND NOT EXISTS (SELECT 1 FROM job_events e WHERE e.job_id = jobs.id)
            AND updated_at > (SELECT coalesce(max(at), 0) FROM job_events))
        OR (NOT EXISTS (SELECT 1 FROM job_events) AND EXISTS (
          SELECT 1 FROM meta WHERE key = 'retention:started_at' OR substr(key, 1, 16) = 'worker_heartbeat'))`,
      )
      .get() !== null);

function settleFailed(
  db: Database,
  job: RedisJob,
  request: JobRequest | undefined,
  at: number,
): boolean {
  const stage = job.snapshot?.stage ?? null;
  const ran = job.state === "active" || job.state === "gone";
  const error = { stage: stage ?? "generator", reason: ran ? ORPHAN_REASON : UNREADABLE_REASON };
  dbRecordJob(db, {
    id: job.id,
    generatorId: request?.generator.id ?? "unknown",
    params: request?.generator.params,
    printerId: request?.printerId ?? "",
    profileId: request?.profileId ?? "",
    state: "failed",
    stage,
    error,
    timings: job.snapshot?.timings,
  });
  appendEvent(db, { jobId: job.id, state: "failed", stage: error.stage, error, at });
  if (!request || !SENT.has(job.snapshot?.state ?? "")) return false;
  holdPrinter(db, { printerId: request.printerId, jobId: job.id, reason: IMPORT_HOLD_REASON, at });
  return true;
}

export function importRedisQueue(db: Database, jobs: RedisJob[], at: number): ImportCounts {
  const counts: ImportCounts = {
    queued: 0,
    canceled: 0,
    failed: 0,
    held: 0,
    skipped: 0,
    released: 0,
  };
  const known = db.query<{ one: number }, [string]>("SELECT 1 AS one FROM jobs WHERE id = ?");
  const unqueuedRetries = db.query<{ id: string; by: string }, []>(
    `SELECT id, retried_by AS by FROM jobs
      WHERE retried_by IS NOT NULL AND NOT EXISTS (SELECT 1 FROM jobs r WHERE r.id = jobs.retried_by)`,
  );
  db.transaction(() => {
    for (const job of [...jobs].sort((a, b) => a.timestamp - b.timestamp)) {
      if (known.get(job.id)) {
        counts.skipped++;
        continue;
      }
      const parsed = jobRequestSchema.safeParse(job.data);
      const request = parsed.success ? parsed.data : undefined;
      if (!request || job.state === "active" || job.state === "gone") {
        counts.failed++;
        if (settleFailed(db, job, request, at)) counts.held++;
      } else if (job.canceled) {
        counts.canceled++;
        dbRecordJob(db, queuedCancelRecord(job.id, request));
        appendEvent(db, { jobId: job.id, state: "canceled", at });
      } else {
        counts.queued++;
        enqueueJob(
          db,
          { id: job.id, request },
          { ...DEFAULT_TIMING, now: () => job.timestamp || at },
        );
      }
    }
    for (const claim of unqueuedRetries.all()) {
      dbReleaseRetry(db, claim.id, claim.by);
      counts.released++;
    }
    const done = db.prepare("INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?)");
    done.run(REDIS_IMPORT_KEY, JSON.stringify({ at, ...counts }));
    done.run(MODE_KEY, "sqlite");
  }).immediate();
  return counts;
}

const refusal = (why: string, fix: string) =>
  `refusing to start: this install ran the Redis queue, and its jobs haven't been moved to SQLite yet, but ${why}. ` +
  `${fix}, then start the worker again (${MIGRATION})`;
const START_REDIS = "Start Redis once (docker compose --profile redis up -d redis)";
const SET_URL =
  "Set REDIS_URL for the worker to the Redis the old release used (Compose's is redis://redis:6379)";

export const importedLine = (c: ImportCounts) =>
  `moved the Redis queue to SQLite: ${c.queued} queued, ${c.canceled} canceled, ${c.failed} failed (${c.held} printer(s) held), ${c.skipped} already in SQLite`;

export async function moveRedisQueue(
  db: Database,
  env: Record<string, string | undefined>,
  log: { info: (message: string) => void; warn: (message: string) => void },
  read: ReadRedis = readRedisQueue,
  now: () => number = Date.now,
): Promise<string | null> {
  if (meta(db, REDIS_IMPORT_KEY) !== undefined) return null;
  const ranRedis = ranRedisBefore(db);
  const nothing = () => {
    importRedisQueue(db, [], now());
    return null;
  };
  if (!env.REDIS_URL) return ranRedis ? refusal("REDIS_URL is unset", SET_URL) : nothing();
  let jobs: RedisJob[];
  try {
    jobs = await read(env.REDIS_URL, REDIS_CHECK_MS);
  } catch (err) {
    const why = err instanceof Error ? err.message : String(err);
    if (ranRedis) return refusal(`Redis can't be reached (${why})`, START_REDIS);
    log.warn(
      `no Redis queue to move: Redis can't be reached (${why}), and this install never ran it`,
    );
    return nothing();
  }
  log.info(importedLine(importRedisQueue(db, jobs, now())));
  return null;
}
