# packages/worker

The worker that drives a job through generate, slice and transport, on the SQLite job queue
([main.ts and mode.ts](#maints-and-modets)). Code in this package carries no comments; the reasons behind it
live here, one section per file.

## Dockerfile

The worker image carries the engines: OpenSCAD (generator) plus PrusaSlicer and OrcaSlicer. It is built on
the bun image, and bun runs the TypeScript worker directly with no `tsc` step.

- **Dependency stage.** Only the manifests are copied first so `bun install` stays layer-cached.
  `bun install --frozen-lockfile` validates the whole workspace graph against `bun.lock`, so every member the
  lockfile lists must be present, including `api` and `web` that the worker never imports. Leave one out and
  bun reports "lockfile had changes" and aborts.
- **PrusaSlicer** comes from apt (Debian trixie). It is multi-arch and truly headless (no xvfb), and its apt
  package pulls its own runtime libraries. It is installed on every arch.
- **OrcaSlicer** ships x86_64 and aarch64 Linux AppImages from v2.4.1. `scripts/install-orca.sh` resolves the
  AppImage for this arch from GitHub's release API and extracts it. `ORCA_RELEASE` is pinned to `2.4.1`, the release the
  bundled profile was exported from, and each AppImage is checked against a pinned sha256. Orca runs headless under xvfb: the Orca slicer plugin spawns it through
  `xvfb-run -a`. The GL/GTK libraries in the apt line (`libopengl0`, `libglu1-mesa`, `libwebkit2gtk`, the
  mesa GL/EGL drivers, gstreamer) are the minimal set found by running `--slice` in this image until it
  produced gcode. `ORCA_DATADIR` points at the bundled vendor profile tree, because Orca leaf presets resolve
  `inherits` against it.
- **OpenSCAD** is built from source in the `openscad` builder stage, on `debian:trixie-slim`, for every arch.
  The distro `openscad` (2021.01) cannot parse the current gridfinity-rebuilt library, which needs a 2023+
  build. `scripts/fetch-openscad-source.sh` downloads the upstream `openscad-2026.11-RC0.src.tar.gz` and checks its
  pinned sha256, its GnuPG signature from the OpenSCAD release key and the commit in its `COMMIT.txt`; then
  `scripts/build-openscad.sh` builds it headless (`NULLGL`, STL export only) and installs it to `/opt/openscad`. It links only against
  Debian trixie's shared libraries, so no `LD_LIBRARY_PATH` is set; the final stage installs their runtime
  packages. `/opt/openscad/share/doc/openscad/SOURCE` names the commit, tarball URL and sha256.

Engine verification details: [archive/M1-WORKER-ENGINES.md](../archive/M1-WORKER-ENGINES.md).

## main.ts and mode.ts

`main.ts` is the image's entry point. That work is `startWorker(env)`, which tests call in process; only the
image's run of the file exits on an error and installs the signal handlers. It always starts the SQLite worker
loop (`startSqliteWorker`, [sqlite.ts](#sqlitets)) and logs `conveyor worker queue: sqlite`.

Before it opens the database it checks its settings and exits with code 1 on a bad value rather than failing jobs
later:

- `CONVEYOR_QUEUE`, through `queueMode` from `@conveyor/shared`, which the api calls too, so the two cannot parse
  it differently. Only `sqlite` (or unset) is accepted. `CONVEYOR_QUEUE=redis` exits with `REDIS_QUEUE_RETIRED`
  ([shared.md](shared.md#queue-modets)); any other value with `CONVEYOR_QUEUE must be sqlite, got <value>`.
- `CONVEYOR_RETENTION_DAYS` (`retentionDays`), `CONVEYOR_ENGINE_TIMEOUT_MS` (`engineTimeoutMs`) and the Elegoo
  settings `ELEGOO_START_TIMEOUT_MS`, `ELEGOO_STATUS_TIMEOUT_MS` and `ELEGOO_WS_PORT` (`checkPluginSettings` from
  `@conveyor/plugin-registry`).

It then opens the database and runs `moveRedisQueue` ([redis-import.ts](#redis-importts)) before anything can be
claimed. A refusal from it closes the database and exits with code 1. After that it parses `WORKER_CONCURRENCY`
once (`workerConcurrency`, `mode.ts`), as a positive integer (default 2), and exits with code 1 on anything else,
because `NaN` would remove the engine cap and `0` would run nothing.

`SIGTERM` or `SIGINT` calls `stop()` and exits 0 once it returns, which is once every running job has been
released ([loop.ts](#loopts)). It then waits, for at most 2 s, for any engine `SIGKILL` still in its grace
(`settleGroupKills`), so an engine that ignored `SIGTERM` is not left running after the worker exits. A `SIGKILL`
is dropped once the engine has exited and closed its output and its process group is empty (`kill(-pid, 0)`
answers `ESRCH`), so a recycled group id is never signalled and an engine that stopped on `SIGTERM` adds no wait.
The handler is installed with `process.once`, so a second signal during the grace period kills the process at
once. A job caught between intent and marker is then failed by the reaper with its printer held, as for any crash
in that window.

`main.ts` also starts `startHeartbeat` (`heartbeat.ts`). It writes `{ at, engines }` to the
`worker_heartbeat:<id>` row of the `meta` table at start and every 15 seconds. `<id>` is `CONVEYOR_WORKER_ID`, or
else the host name, so each worker has its own row; two workers outside containers on one machine need distinct
`CONVEYOR_WORKER_ID`s. Each beat looks for every engine's binary again
(`OPENSCAD_BIN`, `ORCA_BIN`, `PRUSA_BIN`, or `openscad`, `orca-slicer` and `prusa-slicer` on `PATH`), so a binary
removed while the worker runs shows as `missing` within a beat; `stub` with `CONVEYOR_ENGINE_STUB=1`. Each write
also drops the single `worker_heartbeat` row from before per-worker beats and any row over a day old. A worker that stops cleanly (`SIGTERM`, as `docker compose up` sends
before it recreates a container) removes its own row, so only a worker that died stays listed as down. A write that
fails is logged and never stops the worker. The api's `GET /health/deep` reads these rows and ages them on its own clock, so the api and the workers
must share a clock (one host, or synced clocks).

## redis-import.ts

The one-way move of the retired Redis queue's jobs into SQLite (`moveRedisQueue`). `startWorker` runs it once
per start, before the worker claims anything. It is kept for this release and the next, with `bullmq`, `ioredis`
and the worker's `REDIS_URL`; a follow-up removes them, so an install that skips a release must stop at this
one first ([self-hosting.md](../self-hosting.md#upgrading-to-the-release-that-retires-the-redis-queue)).

- **When it runs.** It does nothing once `meta.redis_imported_at` is set. Otherwise it decides whether this
  install ran the Redis queue (`ranRedisBefore`): `meta.queue_mode` is `redis`, or, with no `queue_mode` row,
  the database shows what the Redis queue left behind: a settled `jobs` row with no `job_events` of its own,
  newer than every event, or no `job_events` at all with a `worker_heartbeat` or `retention:started_at` row in
  `meta`.
- **Reading.** With `REDIS_URL` set, it connects read-only, giving Redis `REDIS_CHECK_MS` (3 s) to connect, and
  reads every BullMQ job of the `conveyor-jobs` queue in `waiting`, `prioritized`, `delayed`, `waiting-children`
  and `active` (a paused queue's jobs are among `waiting`), each job's `job:<id>` snapshot and whether its
  `job:<id>:cancel` key is set, and the ids in `jobs:active` that BullMQ no longer has.
- **Writing.** One SQLite transaction (`importRedisQueue`), oldest `job.timestamp` first. An id that already has a
  `jobs` row is skipped.

  | Redis job | In SQLite |
  | --- | --- |
  | `waiting`, `prioritized`, paused or `delayed` (a held or busy printer) | `queued`, through `enqueueJob` with `created_at` set to the job's own timestamp, so per-printer order is kept. A printer hold already lives in SQLite and keeps the job waiting at `takePrinterSlot` |
  | any of those with its cancel key set | `canceled` (`queuedCancelRecord`) |
  | `active` (its worker was stopped for the upgrade), or an id only in `jobs:active` | `failed` with `ORPHAN_REASON`, "the worker stopped before recording how this job ended; check the printer before you retry", at the stage from its snapshot. If that snapshot reached `transferring` or `printing`, its printer is held with `IMPORT_HOLD_REASON`: "the worker stopped while this job was sending to or printing on this printer, before the Redis queue was moved to SQLite; check the printer before releasing it" |
  | a job whose request doesn't parse (`jobRequestSchema`) | `failed` with "its request couldn't be read when the Redis queue was moved to SQLite" |

  Then it releases every `retried_by` claim whose retry has no `jobs` row (`dbReleaseRetry`): the Redis-era api
  claimed the retry and then failed before enqueueing it, so the original returns to **Needs you**. Its `Queue`
  is opened with `skipMetasUpdate`, so reading writes nothing to Redis.

  In the same transaction it sets `meta.redis_imported_at` (the time and the counts, `released` included) and `meta.queue_mode` to
  `sqlite`, then logs one line, such as
  `moved the Redis queue to SQLite: 3 queued, 0 canceled, 1 failed (1 printer(s) held), 0 already in SQLite`.
- **After it ran.** Redis is never read again, even with `REDIS_URL` still set, and Redis itself is left
  untouched.
- **Refusals.** When the install ran Redis but `REDIS_URL` is unset, or Redis can't be reached, it writes nothing
  and the worker exits 1 with "refusing to start: this install ran the Redis queue, and its jobs haven't been
  moved to SQLite yet, but …", then the fix and the upgrade section's link. With `REDIS_URL` unset the fix is
  "Set REDIS_URL for the worker to the Redis the old release used (Compose's is redis://redis:6379)"; with Redis
  unreachable it is "Start Redis once (docker compose --profile redis up -d redis)". Nothing is half-moved.
- **An install that never ran Redis.** With no `REDIS_URL` it reads nothing. With `REDIS_URL` set but Redis
  unreachable (the default Compose stack, where the `redis` service stays under its profile) it logs one
  warning. A Redis that does answer is read and moved as above. Either way it records `redis_imported_at`, so it
  never looks again.

## printer-lock.ts

`printerLock(store, options)` is the per-printer lock of the pipeline's queue-less path: `printStage` takes it when
the run has no `queue` hooks, which only tests build. The SQLite queue never uses it, because its `TAKE_SLOT`
already serializes printers ([queue-deps.ts](#queue-depsts)). No lock store ships; tests pass an in-memory
`LockStore`. The lock is `printer:<id>:lock` with a token per job and a 60 s lease, renewed every 20 s; renew and
release only touch the key while it still holds the job's token. `printStage` takes the lock before the idle check
and releases it in a `finally` once the print settles. A job whose printer is locked waits, polling every 2 s,
until it gets the lock or is canceled. Before each claim the lock checks the printer's SQLite hold again, and
refuses the job with `printer is on hold: <reason>` while one is set. `confirm()` fails the print with
`PrintNotStartedError` ("the printer lock was lost before the print started, so nothing was started") once the
lease is lost or went unrenewed for 60 s. `pause` is the abortable wait the lock polls with; `queue-deps.ts` uses
it too.

A canceled print is stopped (`stopPrinter`, `stop.ts`) before that `finally` releases the lock, so the next job
waiting for the printer doesn't find it still printing and fail as busy. `settleError` then reuses that stop's
result (`run.stop`) instead of sending a second one. The wait for the stop is bounded at 20 s (`STOP_BOUND_MS`,
above the shipped transports' 15 s cancel timeout), because `TransportPlugin.cancel` doesn't require a bound of
its own. When the bound expires, the worker aborts the signal it passed to `cancel()` and settles the job
`failed`: "cancel requested but the printer did not confirm the stop: no answer within 20000 ms; check the
printer".

On the SQLite queue a hold placed mid-job makes the sliced job wait at `takePrinterSlot`. When a transport throws
`PrintMayHaveStartedError` (Moonraker's print start gave no answer, or Elegoo's `START_PRINT` was sent but not
acknowledged), `printStage` holds the printer, with that error as the reason, until someone releases it.

## printer-files.ts

After every print `printStage` starts settles (done, failed, or canceled on the printer), and while the printer lock or the SQLite slot is
still held, `prunePrinter` calls the transport's `pruneFiles` with the names to keep. `filesToKeep` builds them
from `CONVEYOR_PRINTER_KEEP_FILES` (default 5, decimal digits only, parsed with zod in `printerKeepFiles`): this job's `printerFileName` plus the printer's most recent
earlier jobs that got past slicing (`dbListJobs` with `reachedPrinter`: a `done` row, which the retired Redis queue recorded with no stage, or any row whose stage is `transport`; a job canceled while queued or reaped before any stage, recorded with no stage, does not count), up to that many. Jobs
that failed while generating or slicing never put a file on the printer, so they don't use up a place. At 0 it
names none, but the transport still spares whatever file the printer has loaded, and Klipper keeps a finished
print's file loaded, so on Moonraker that file goes at a later cleanup rather than at settle. The prune is
skipped for a canceled run, a submit that threw `PrintNotStartedError` (refused, or its lock lost before START)
or `PrintMayHaveStartedError`. Just before pruning it calls `ctx.confirmStart()`, the printer lock's token check on the queue-less path
([printer-lock.ts](#printer-lockts)), and leaves the files alone if the lock was lost, so a job that lost the printer never deletes the file the
job now holding it uploaded. A prune that throws or passes its 60 s timeout is logged in the worker log, naming
any files it did remove, and never fails the job. `printerKeepFiles` parses the variable when the worker starts
and stops it, naming the variable, on anything but a whole number 0 or more.

## logger.ts

The worker logs through pino: one JSON line per message, with `level` as a name, an ISO `time` and
`"service":"worker"`. `jobLog(jobId)` gives a job's pipeline its `log`, so every line about a job carries its
`jobId`: the SQLite loop asks `sqliteBase`'s `logFor` for one per job. Lines from the
printer lock, reaper, retention and heartbeat carry a `component`. The per-stage and settled events keep
`job-log.ts`'s `jsonLine`, which writes the same `time` and `level` fields.

## sqlite.ts

`startSqliteWorker(env, concurrency)` starts `startQueueWorker` on the database `DB_PATH` names, with the
parsed concurrency, `DATA_DIR` and a unique owner (host, pid and a random id). `sqliteBase` resolves job targets and
printers from that database.

## pipeline.ts

- `runJob` and `resumeJob` log the job's lifecycle as one JSON line per event through
  `PipelineDeps.event`, which defaults to `jsonLine` (`job-log.ts`, stdout). They log a `stage` line each time
  the job enters a stage, and one `settled` line when it ends. That line carries the outcome (`done`,
  `canceled`, `failed` or `lease lost`), the stage it ended in, the total duration, each stage's duration and,
  for `failed`, the reason.
- Every status a transport yields while a print is watched calls `printerSeen(printerId)` before it is handled,
  so a printer that is printing keeps a fresh `lastSeenAt` without a probe. `sqlite.ts` wires it
  to `markPrinterSeen` (`printer-target.ts`). `transferring` does not count: Moonraker and Elegoo yield it
  before they contact the printer. A stream that fails before the printer's first status marks nothing.
- A failed last-seen write never fails the print. It is logged, and noted once on the job
  (`SEEN_WRITE_FAILED`).
- After slicing, and again when a job resumes from its stored G-code, the worker calls
  `PipelineDeps.readFilament(gcodePath)` (`readFilamentUse`) and keeps the result for the job's
  history row. A read that fails is noted on the job (`FILAMENT_NOT_READ`) and never fails it; G-code without
  the estimate records nothing. Filament reported by the printer itself is not read.

- Settlement runs outside the stage `try`, so an error while settling a finished or printer-canceled job
  (such as the history write) propagates as is. It is not re-settled as `failed`, and the finished job's work
  directory is kept.

## settle.ts

- History is written before the terminal status is published, so a job whose status says `done`, `canceled` or
  `failed` has already been offered to SQLite.
- The history write gets 3 attempts, waiting `historyRetryMs` (default 250 ms) and then twice that between
  them.
- A settled job publishes its notes as the status `message`, in every state; a failed job's `error.reason`
  carries only the stage's reason.
- When every attempt fails, `history not recorded after 3 attempts: <error>` is added to the job's notes, so
  it appears in the published status, and the job then rejects. A failed job
  rejects with an `AggregateError` carrying both its stage error and the history error.
- A materialized profile that cannot be removed after slicing does not fail the job; it is added to the
  job's notes, which appear in the terminal status message.
- A failed job removes everything in its work directory but `engine.log`, so the job
  page keeps its **Engine log** download; a failure before any engine ran removes the whole directory. A
  canceled job removes it all. The retention reaper removes what a failed job kept, like any finished job's
  folder. A job the queue reaper cancels without a worker (`queue/reaper.ts`) keeps whatever its folder holds
  until retention.

## loop.ts

`startQueueWorker` runs jobs from the SQLite queue; `sqlite.ts` starts it.

- **Claim.** Every `claimIdleMs` (1 s), and at once when a job leaves engine work or ends, it claims while
  fewer than `concurrency` (`WORKER_CONCURRENCY`) of its jobs run an engine. A job counts from its claim
  until it reaches the printer slot; a job waiting at the slot, on the printer or resumed does not count.
  A claimed orphan runs `resumeJob`, any other job `runJob`, in `<dataDir>/<jobId>`. Before `runJob` the
  folder is emptied, so a requeued job never reuses the run before's model, g-code or `engine.log`: a slicer
  that exits 0 without writing fails the job instead of passing on the old file. A resumed job keeps its
  folder. A job id that isn't a UUID (`job-folder.ts`) names no folder: the job fails at that first claim
  with `refusedJobId`, before anything touches the disk. Every id the api has minted is a `randomUUID()`.
- **Run timer.** Each job has one timer, every `tickMs` (1 s). Each tick reads `isCancelRequested` and aborts
  the run when it is set, so a cancel reaches a running engine within a second. It also reads the lease
  (`leaseHeld`) and treats one another worker has taken, or that has run out, as lost, so a worker that
  wakes from a stall stops its engine on its next tick rather than at its next renewal. Every
  `renewEvery`-th tick (10th) renews the lease.
- **Renewal.** `renewLease` changing nothing is a lost lease. `SQLITE_BUSY` is retried every `busyRetryMs`
  (1 s) until `busyMarginMs` (5 s) before the lease ends, then the lease counts as lost. A lost lease aborts
  the run with `LeaseLostError`.
- **Reaper.** `reapExpired` runs at start and every `reapMs` (10 s).
- **Event pruning.** `pruneEvents` runs at start and every `pruneMs` (1 hour). It deletes the `job_events` of
  jobs settled more than `retentionMs` (`EVENT_RETENTION_MS`, 7 days) ago; the `jobs` row stays as history.
  It deletes at most `pruneBatch` (`PRUNE_BATCH`, 5,000) events, oldest first, per write transaction, and
  waits `prunePauseMs` (100 ms) between batches, so a backlog never holds the write lock long enough for the
  api's `busy_timeout` (5 s) to run out. Only one sweep runs at a time, and `stop()` ends it after its batch.
  The sweep lives in the worker because only the worker runs a loop; a failure is logged and
  retried on the next tick.
- **Known limits.** An orphan is only claimed while an engine slot is free, because `claimJob` cannot ask for
  orphans alone. An idle worker takes the write lock for each claim attempt, without the design's read-only
  `SELECT EXISTS` first.
- **Stop.** `stop()` stops claiming, then releases each running job by where it is:
  - before the intent (generating, slicing, waiting at the slot): the run is aborted and `releaseLease`
    requeues it with `run_after = now`, the attempt not counted;
  - between intent and marker: the submit is left to finish, the marker is written, then the job is
    released as below;
  - after the marker: the run is aborted without touching the printer, and `releaseLease` leaves it an orphan
    for the next worker to resume.

  The abort is a `LeaseLostError`, so the run writes nothing itself; the release is the one write. Compose
  gives the worker `stop_grace_period: 60s`, enough for a g-code upload on the local network. An upload that
  outlasts it is killed between intent and marker, and the reaper then fails the job and holds the printer.

## queue-deps.ts

`queueDeps` turns a claimed SQLite lease into the pipeline's status, history and cancel deps, plus the
`queue` hooks the print and settle steps call. `startQueueWorker` builds one per job. Only the pipeline's queue-less path, which tests
build, runs without `queue` ([printer-lock.ts](#printer-lockts)).

| Step | On the SQLite queue |
| --- | --- |
| Status | `writeStatus`. A repeat of the same state and stage (progress) is written at most once per `progressFlushMs` (1 s), keeping only the latest; a new state or stage is written at once and drops the pending progress |
| Printer slot | `takePrinterSlot` before `transferring`. While the printer is busy or held, the job writes `slicing` with progress 1 and `sliced; waiting for the printer` once, and retries every `slotRetryMs` (1 s). A cancel during the wait ends it |
| Marker | `markSubmitted` with the handle, the model path, the G-code path and the notes so far right after `submit()`, so the marker is written before the first `printing` status, and a worker that resumes the job finds the paths it needs. Pending progress is dropped first: a `transferring` update flushed after the marker would be refused, and a refused write reads as a lost lease |
| Cancel | `cancelRequested` reads `isCancelRequested`. A canceled job, or one the printer reports canceled, settles through `settleCancel`: confirmed when nothing reached the printer or it stopped, otherwise `failed` with the printer held |
| History | the history step writes `model_path`, `gcode_path`, `notes`, the final `stage`, `timings` and `filament_json` and the final message, and clears `progress`, all under the lease. A done or failed job's terminal status write then sets the same stage, timings and message; a canceled job settles through `settleCancel`, which writes only the state, so its history comes from this step |
| Resume | `resumeJob` runs a claimed orphan: it reads the stored handle, artifact paths, the first attempt's notes and stage timings (`readResumeState`) into the run, publishes `printing` with `resumed after worker restart` and the timings, and watches the print. So a resumed job that ends `done` keeps its download links and every stage's duration. It never generates, slices or submits. When it cannot reconnect (no readable handle, an unknown transport or printer, a first status read that fails or a stream that ends before any status) it settles through `failResume`: `failed` with the printer held. A cancel during that first read stops the printer as usual. A failure after the first status is an ordinary print failure |
| Lost lease | a fenced write that changes nothing aborts the run with `LeaseLostError`, and so does `checkLease` (`leaseHeld` in `@conveyor/shared/queue`), which runs when each engine exits (`ctx.checkLease`, called by `runEngine`) and before any settle deletes files. A run that stalled past its lease therefore never reads, copies or deletes the new owner's files after an engine step. The run leaves its work directory to the job's new owner, or to retention, and writes nothing more; it does not stop the printer, because whoever holds the job next decides |

A `submit()` that fails settles `failed` inside the upload window, which holds the printer. The exception is
`PrintNotStartedError`, which means the printer never started the print: it refused before or after the
upload, the upload was canceled, or it rejected `START_PRINT`. A partial or whole file may be on the
printer, but nothing is printing. The worker first clears the intent with `markNotSubmitted`, so the job
fails with that error and the printer is not held. If that fenced write changes nothing, the run stops with
`LeaseLostError` and settles nothing.

A canceled job's history records no `model_path` or `gcode_path`, because its work directory has already
been removed. So its receipt shows no download buttons that would answer 410.

## profile.ts

`resolveProfileForSlice` returns the profile directory a slicer adapter should read.

- A bundled (unedited) profile keeps its immutable `/profiles` path, and its `cleanup` is a no-op. `cleanup`
  is idempotent for both sources.
- An edited profile is re-validated at the worker trust boundary, then written under the per-job work
  directory with fixed file names only. Neither the profile id nor any request input becomes part of a
  filesystem path.
- The slicer's editable format picks the shape: Orca writes three JSON documents, Prusa writes one
  `config.ini`. A slicer with no editable format always uses its bundled path.
- Before writing, the fixed `profile` child is removed, since a crashed earlier attempt may have left it
  behind. `rm` removes a symlink rather than following it. The directory is then recreated with mode `0700`.
- The Prusa directory holds only `config.ini`, so the slicer's config loader sees exactly one config and no
  bundled `.ini` leaks in beside the edit.
- When validating or writing fails, the partial directory is removed. If that removal also fails, the
  `StageError` reason ends with `; partial profile not removed: <error>`.

## Registry

`buildRegistry` from `@conveyor/plugin-registry` (`plugins/registry/builtin`) registers every bundled plugin.
The worker is the only process that runs the adapters; the api builds the same registry but only reads it
([ADR 0001](../adr/0001-plugin-isolation.md): in-process adapters, isolated engines).
