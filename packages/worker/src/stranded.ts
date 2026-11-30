import type { Database } from "bun:sqlite";
import { JOB_QUEUE, type QueueMode } from "@conveyor/shared";
import { type JobType, Queue } from "bullmq";
import { Redis } from "ioredis";

export const REDIS_CHECK_MS = 3000;
const UNSETTLED: JobType[] = ["waiting", "delayed", "prioritized", "active", "waiting-children"];
const SWITCHING = "docs/self-hosting.md#switching-the-job-queue";

type Env = Record<string, string | undefined>;
export type CountRedis = (url: string, timeoutMs: number) => Promise<number>;

export async function countRedisJobs(url: string, timeoutMs: number): Promise<number> {
  const connection = new Redis(url, {
    connectTimeout: timeoutMs,
    maxRetriesPerRequest: 0,
    retryStrategy: () => null,
  });
  connection.on("error", () => {});
  const queue = new Queue(JOB_QUEUE, { connection });
  queue.on("error", () => {});
  const timer = AbortSignal.timeout(timeoutMs);
  try {
    const counts = await Promise.race([
      queue.waitUntilReady().then(() => queue.getJobCounts(...UNSETTLED)),
      new Promise<never>((_, reject) =>
        timer.addEventListener("abort", () => reject(timer.reason)),
      ),
    ]);
    return Object.values(counts).reduce((sum, n) => sum + n, 0);
  } finally {
    await queue.close().catch(() => {});
    connection.disconnect();
  }
}

export function countSqliteJobs(db: Database): number {
  const row = db
    .query<{ n: number }, []>(
      "SELECT count(*) AS n FROM jobs WHERE state NOT IN ('done', 'failed', 'canceled')",
    )
    .get();
  return row?.n ?? 0;
}

const MODE_KEY = "queue_mode";

export function lastQueueMode(db: Database): QueueMode | null {
  const row = db
    .query<{ value: string }, [string]>("SELECT value FROM meta WHERE key = ?")
    .get(MODE_KEY);
  return row?.value === "redis" || row?.value === "sqlite" ? row.value : null;
}

const ranRedisBefore = (db: Database) =>
  db
    .query(
      `SELECT 1 WHERE EXISTS (
          SELECT 1 FROM jobs WHERE state IN ('done', 'failed', 'canceled')
            AND NOT EXISTS (SELECT 1 FROM job_events e WHERE e.job_id = jobs.id)
            AND updated_at > (SELECT coalesce(max(at), 0) FROM job_events))
        OR (NOT EXISTS (SELECT 1 FROM job_events) AND EXISTS (
          SELECT 1 FROM meta WHERE key = 'retention:started_at' OR substr(key, 1, 16) = 'worker_heartbeat'))`,
    )
    .get() !== null;

const refusal = (n: number, other: QueueMode, mode: QueueMode) =>
  `refusing to start: ${n} job(s) are still waiting or running in the ${other} queue, and CONVEYOR_QUEUE=${mode} would never run them. ` +
  `Set CONVEYOR_QUEUE=${other} again and let them finish or cancel them, then switch (${SWITCHING})`;

const uncheckable = (why: string) =>
  `refusing to start: this install ran the redis queue before, and ${why}, so the worker can't check it for jobs CONVEYOR_QUEUE=sqlite would never run. ` +
  `Start Redis once (docker compose --profile redis up -d) so the worker can check it, or set CONVEYOR_QUEUE=redis to keep the Redis queue (${SWITCHING})`;

async function check(
  mode: QueueMode,
  db: Database,
  env: Env,
  warn: (message: string) => void,
  countRedis: CountRedis,
): Promise<string | null> {
  if (mode === "redis") {
    const n = countSqliteJobs(db);
    return n > 0 ? refusal(n, "sqlite", mode) : null;
  }
  const last = lastQueueMode(db);
  const ranRedis = last === "redis" || (last === null && ranRedisBefore(db));
  if (!env.REDIS_URL) return ranRedis ? uncheckable("REDIS_URL is unset") : null;
  let n: number;
  try {
    n = await countRedis(env.REDIS_URL, REDIS_CHECK_MS);
  } catch (err) {
    const why = err instanceof Error ? err.message : String(err);
    if (ranRedis) return uncheckable(`Redis can't be reached (${why})`);
    warn(`couldn't check Redis for jobs left in the redis queue (${why}); starting anyway`);
    return null;
  }
  return n > 0 ? refusal(n, "redis", mode) : null;
}

export async function strandedJobs(
  mode: QueueMode,
  db: Database,
  env: Env,
  warn: (message: string) => void,
  countRedis: CountRedis = countRedisJobs,
): Promise<string | null> {
  const said = await check(mode, db, env, warn, countRedis);
  if (said === null)
    db.prepare("INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?)").run(MODE_KEY, mode);
  return said;
}
