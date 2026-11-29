import type { Database } from "bun:sqlite";
import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { buildRegistry } from "@conveyor/plugin-registry";
import {
  JOB_QUEUE,
  type JobRequest,
  jobCancelKey,
  jobControlChannel,
  jobSnapshotKey,
  logErrors,
  parseStatusEvent,
  StageError,
} from "@conveyor/shared";
import {
  dbRecordJob,
  dbResolveJobTarget,
  openDb,
  queuedCancelRecord,
  type SettledJob,
} from "@conveyor/shared/db";
import { readFilamentUse } from "@conveyor/shared/node";
import { holdPrinter, printerHoldReason } from "@conveyor/shared/queue";
import { DelayedError, type Job, Queue, Worker } from "bullmq";
import { Redis, type RedisOptions } from "ioredis";
import { z } from "zod";
import { type HoldWaitDeps, waitOutHold } from "./hold-wait.js";
import { readJobPayload } from "./job-payload.js";
import { jobLog, logger } from "./logger.js";
import { workerConcurrency } from "./mode.js";
import { runJob, type TerminalRecord } from "./pipeline.js";
import { filesToKeep, printerKeepFiles } from "./printer-files.js";
import { printerLock, redisLockStore } from "./printer-lock.js";
import { markPrinterSeen, resolvePrinterTarget } from "./printer-target.js";
import { resolveProfileForSlice } from "./profile.js";
import { redisReaperDeps, startRedisReaper, WORKER_OPTIONS } from "./redis-reaper.js";
import { type LiveJobs, liveFromParams } from "./retention.js";
import { messageOf, type PipelineDeps } from "./run.js";
import { StatusBus } from "./status.js";

export interface RedisWorkerDeps {
  connect: (url: string, options?: RedisOptions) => Redis;
  makeDir: (dir: string) => Promise<unknown>;
  queue: string;
}

export interface RedisWorker {
  worker: Worker<unknown>;
  live: () => Promise<LiveJobs>;
  stop: () => Promise<void>;
}

const LIVE_STATES = ["waiting", "active", "delayed", "prioritized", "waiting-children"] as const;

const defaultDeps: RedisWorkerDeps = {
  connect: (url, options = {}) => new Redis(url, options),
  makeDir: (dir) => mkdir(dir, { recursive: true }),
  queue: JOB_QUEUE,
};

const readable = z.string().optional().catch(undefined);

const looseRequest = z.object({
  generator: z.object({ id: readable, params: z.unknown().optional() }).optional().catch(undefined),
  printerId: readable,
  profileId: readable,
});

function requestOf(data: unknown): JobRequest {
  const loose = looseRequest.safeParse(data);
  const found = loose.success ? loose.data : {};
  return {
    generator: { id: found.generator?.id ?? "unknown", params: found.generator?.params },
    printerId: found.printerId ?? "unknown",
    profileId: found.profileId ?? "unknown",
  };
}

export function settledJob(jobId: string, req: JobRequest, extra: TerminalRecord): SettledJob {
  return {
    id: jobId,
    generatorId: req.generator.id,
    params: req.generator.params,
    printerId: req.printerId,
    profileId: req.profileId,
    state: extra.state,
    stage: extra.stage ?? null,
    error: extra.stage && extra.reason ? { stage: extra.stage, reason: extra.reason } : undefined,
    modelPath: extra.modelPath,
    gcodePath: extra.gcodePath,
    timings: extra.timings,
    filament: extra.filament,
    notes: extra.notes,
  };
}

type PrinterDeps = Pick<
  PipelineDeps,
  "resolveJobTarget" | "resolvePrinter" | "printerSeen" | "holdPrinter" | "printerFilesToKeep"
>;

export function redisPrinterDeps(
  db: () => Database,
  env: Record<string, string | undefined>,
): PrinterDeps {
  const keepFiles = printerKeepFiles(env);
  return {
    resolveJobTarget: (r) => dbResolveJobTarget(db(), r.printerId, r.profileId),
    resolvePrinter: async (printerId) => resolvePrinterTarget(db(), printerId),
    printerSeen: (printerId) => markPrinterSeen(db(), printerId),
    holdPrinter: (jobId, printerId, reason) =>
      holdPrinter(db(), { printerId, jobId, reason, at: Date.now() }),
    printerFilesToKeep: (printerId, jobId) => filesToKeep(db(), keepFiles, printerId, jobId),
  };
}

export function startRedisWorker(
  env: Record<string, string | undefined>,
  deps: RedisWorkerDeps = defaultDeps,
): RedisWorker {
  const concurrency = workerConcurrency(env);
  const url = env.REDIS_URL ?? "redis://redis:6379";
  const dataDir = env.DATA_DIR ?? "/data";
  const db = () => openDb(env.DB_PATH);
  const printerDeps = redisPrinterDeps(db, env);
  const connect = (name: string, options?: RedisOptions) =>
    logErrors(deps.connect(url, options), name);
  const connection = connect("queue connection", { maxRetriesPerRequest: null });
  const commands = connect("commands");
  const registry = buildRegistry();
  const bus = new StatusBus(commands);
  const printers = printerLock(redisLockStore(commands), {
    held: (printerId) => printerHoldReason(db(), printerId),
    log: (message) => logger.info({ component: "printer lock" }, message),
  });
  const publish: PipelineDeps["publish"] = (id, state, extra) => bus.publish(id, state, extra);

  function recordTerminal(jobId: string, req: JobRequest, extra: TerminalRecord): void {
    dbRecordJob(db(), settledJob(jobId, req, extra));
  }

  async function failEarly(jobId: string, req: JobRequest, err: unknown): Promise<void> {
    const stage = err instanceof StageError ? err.stage : "generator";
    const reason = err instanceof StageError ? err.reason : messageOf(err);
    try {
      recordTerminal(jobId, req, { state: "failed", stage, reason });
    } catch (recordErr) {
      logger.error({ jobId }, `history not recorded: ${messageOf(recordErr)}`);
    }
    await publish(jobId, "failed", { stage, error: { stage, reason } });
  }

  const holdWait = (req: JobRequest): HoldWaitDeps => ({
    held: (printerId) => printerHoldReason(db(), printerId),
    canceled: async (jobId) => (await commands.exists(jobCancelKey(jobId))) === 1,
    settleCanceled: async (jobId) => {
      if (await publish(jobId, "canceled")) dbRecordJob(db(), queuedCancelRecord(jobId, req));
    },
    shownAs: async (jobId) => parseStatusEvent(await commands.get(jobSnapshotKey(jobId))),
    showQueued: async (jobId, message) => {
      await publish(jobId, "queued", { message });
    },
    delayed: () => lookup.getDelayed(),
    printerOf: (other) => requestOf(other.data).printerId,
  });

  async function handle(job: Job<unknown>, token?: string): Promise<unknown> {
    const jobId = job.id;
    if (!jobId) throw new Error("job has no id");
    let req = requestOf(job.data);
    try {
      req = await readJobPayload(jobId, job.data, publish);
      if ((await waitOutHold(job, token, req.printerId, holdWait(req))) === "canceled") return;
    } catch (err) {
      if (err instanceof DelayedError) throw err;
      await failEarly(jobId, req, err);
      throw err;
    }
    const controller = new AbortController();
    const control = connect(`job ${jobId} control`);
    try {
      let workDir: string;
      try {
        workDir = join(dataDir, jobId);
        await deps.makeDir(workDir);
        control.on("message", () => controller.abort());
        await control.subscribe(jobControlChannel(jobId));
      } catch (err) {
        await failEarly(jobId, req, err);
        throw err;
      }
      return await runJob(
        { jobId, req, workDir, controller },
        {
          registry,
          publish,
          record: recordTerminal,
          ...printerDeps,
          printerLock: printers,
          readFilament: readFilamentUse,
          resolveProfile: (target, dir) => resolveProfileForSlice(target, dir),
          cancelRequested: async () => (await commands.exists(jobCancelKey(jobId))) === 1,
          log: jobLog(jobId),
        },
      );
    } finally {
      await control.quit().catch(() => control.disconnect());
    }
  }

  const worker = logErrors(
    new Worker<unknown>(deps.queue, handle, {
      ...WORKER_OPTIONS,
      connection,
      concurrency,
    }),
    "worker",
  );
  worker.on("ready", () => logger.info("conveyor worker ready"));
  worker.on("failed", (job, err) => logger.error({ jobId: job?.id }, `job failed: ${err.message}`));

  const lookup = logErrors(new Queue(deps.queue, { connection }), "queue lookup");
  const stopReaper = startRedisReaper({
    ...redisReaperDeps(commands, lookup, (message) =>
      logger.info({ component: "reaper" }, message),
    ),
    db,
  });

  return {
    worker,
    live: async () =>
      liveFromParams(
        (await lookup.getJobs([...LIVE_STATES])).flatMap((job) =>
          job?.id ? [{ id: job.id, params: requestOf(job.data).generator.params }] : [],
        ),
      ),
    stop: async () => {
      stopReaper();
      await worker.close();
      await lookup.close();
      await Promise.all([connection.quit(), commands.quit()]);
    },
  };
}
