# ADR 0004 — A job queue in SQLite instead of BullMQ and Redis

- **Status:** Accepted, rolled out: the Redis queue is retired (this release); the one-time migration stays one more release
- **Date:** 2026-11-21

## Context

Every job runs through BullMQ on Redis, and Redis also carries the status bus, the cancel flag and channel, a per-job snapshot and the active-jobs set. A worker restart mid-print can rerun the job and send the g-code to the printer again (#5). The snapshot, the active set and the history can disagree, and self-hosting needs a `redis` container for state the api and worker already share a SQLite database for. The full analysis is in [design/sqlite-queue.md](../design/sqlite-queue.md).

## Decision

- **Move the queue and its four side roles into the shared SQLite database.** Leases live on the `jobs` row and are fenced by a token, so a worker that lost its lease writes nothing. Live status goes to a `job_events` table that the api polls.
- **Never resubmit on an unknown outcome.** The queue records a durable intent before `submit()` and a marker after it. A job with neither is requeued, a job with the marker is resumed, and a job with only the intent fails and holds the printer until an operator releases it.
- **Roll out behind a flag.** `CONVEYOR_QUEUE=sqlite` plus `CONVEYOR_QUEUE_UNSTABLE=1` selected the new path while it was built. Since #19 `sqlite` is the default, the unstable flag is gone, and Redis was opt-in with `CONVEYOR_QUEUE=redis`, with the worker refusing to start while the other queue still held jobs. This release deletes the Redis path: SQLite is the only job queue, and `CONVEYOR_QUEUE=redis` stops the api and the worker at boot.
- **Move an old Redis queue once, then forget it.** On its first start after the upgrade, the worker of an install that ran Redis reads that queue read-only and moves its jobs to SQLite in one transaction (`packages/worker/src/redis-import.ts`), then never reads Redis again. Jobs a stopped worker was running fail with a "check the printer" reason, and hold their printer if they had reached it.

## Consequences

- A crash inside the upload window needs a person: the **Release hold** button on the printer's card, which sends `POST /catalog/printers/:id/release` with `{ "confirm": true }`.
- Cancel waits for a poll, at most 1 s, instead of a pub/sub message.
- Only the SQLite queue ships and needs tests. The migration keeps `bullmq` and `ioredis` in the worker, `REDIS_URL` on the worker, the `redis` Compose service under its profile, and a Redis service in CI's `test` job for one more release; a follow-up removes them. An install that skips a release must stop at this one first.
- Rolling back is not supported once jobs have run on SQLite, because the old release would run the Redis jobs again. The way back is the backup taken before the upgrade.
- Rejected: keeping BullMQ with `maxStalledCount: 0` (fails every interrupted job and keeps Redis), a SQLite queue package (too much churn for the core path), and Postgres with `LISTEN`/`NOTIFY` (adds a container). The design's [Alternatives considered](../design/sqlite-queue.md#alternatives-considered) has the full list.
