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

const refusal = (n: number, other: QueueMode, mode: QueueMode) =>
  `refusing to start: ${n} job(s) are still waiting or running in the ${other} queue, and CONVEYOR_QUEUE=${mode} would never run them. ` +
  `Set CONVEYOR_QUEUE=${other} again and let them finish or cancel them, then switch (${SWITCHING})`;

export async function strandedJobs(
  mode: QueueMode,
  db: Database,
  env: Env,
  warn: (message: string) => void,
  countRedis: CountRedis = countRedisJobs,
): Promise<string | null> {
  if (mode === "redis") {
    const n = countSqliteJobs(db);
    return n > 0 ? refusal(n, "sqlite", mode) : null;
  }
  if (!env.REDIS_URL) return null;
  const n = await countRedis(env.REDIS_URL, REDIS_CHECK_MS).catch((err: unknown) => {
    warn(
      `couldn't check Redis for jobs left in the redis queue (${err instanceof Error ? err.message : String(err)}); starting anyway`,
    );
    return 0;
  });
  return n > 0 ? refusal(n, "redis", mode) : null;
}
