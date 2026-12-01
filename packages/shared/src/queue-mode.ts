export type QueueMode = "sqlite";

export const REDIS_QUEUE_RETIRED =
  "CONVEYOR_QUEUE=redis is no longer supported: the Redis queue was retired, and SQLite is the only job queue. Remove CONVEYOR_QUEUE from .env, and COMPOSE_PROFILES=redis once the worker has started: on its first start the worker moves the Redis queue's jobs to SQLite (docs/self-hosting.md#upgrading-to-the-release-that-retires-the-redis-queue)";

export function queueMode(env: Record<string, string | undefined>): QueueMode {
  const mode = env.CONVEYOR_QUEUE || "sqlite";
  if (mode === "sqlite") return mode;
  if (mode === "redis") throw new Error(REDIS_QUEUE_RETIRED);
  throw new Error(`CONVEYOR_QUEUE must be sqlite, got ${mode}`);
}
