import { checkPluginSettings } from "@conveyor/plugin-registry";
import { queueMode, retentionDays } from "@conveyor/shared";
import { openDb, retireEnvMoonrakerKey } from "@conveyor/shared/db";
import { engineTimeoutMs, settleGroupKills } from "@conveyor/shared/node";
import { uploadSettings } from "@conveyor/shared/uploads";
import { startHeartbeat } from "./heartbeat.js";
import { logger } from "./logger.js";
import { workerConcurrency } from "./mode.js";
import {
  sqliteFinishedBefore,
  sqliteLive,
  sqliteRetentionState,
  startRetention,
} from "./retention.js";
import { strandedJobs } from "./stranded.js";

export interface StartedWorker {
  mode: string;
  stop: () => Promise<void>;
}

async function stopAfter(stopHeartbeat: () => void, worker: { stop: () => Promise<void> }) {
  stopHeartbeat();
  await worker.stop();
  await settleGroupKills();
}

export async function startWorker(env: Record<string, string | undefined>): Promise<StartedWorker> {
  const mode = queueMode(env);
  retentionDays(env);
  engineTimeoutMs(env);
  checkPluginSettings(env);
  const db = openDb(env.DB_PATH);
  const adopted = retireEnvMoonrakerKey(db, env.MOONRAKER_API_KEY || undefined);
  if (adopted?.length)
    logger.info(
      `MOONRAKER_API_KEY is now saved as the API key of printer(s) ${adopted.join(", ")}; it is no longer read, so remove it from .env`,
    );
  else if (env.MOONRAKER_API_KEY)
    logger.warn(
      "MOONRAKER_API_KEY is no longer read; save the key on each Moonraker printer in Settings instead",
    );
  const stranded = await strandedJobs(mode, db, env, (message) => logger.warn(message));
  if (stranded) {
    db.close();
    throw new Error(stranded);
  }
  const dirs = {
    dataDir: env.DATA_DIR ?? "/data",
    uploadDir: uploadSettings(env).dir,
    finishedBefore: (cutoff: number) => sqliteFinishedBefore(db, cutoff),
    state: sqliteRetentionState(db),
    log: (line: string) => logger.info({ component: "retention" }, line),
  };
  const concurrency = mode === "sqlite" ? workerConcurrency(env) : 0;
  logger.info(`conveyor worker queue: ${mode}`);
  const stopHeartbeat = startHeartbeat(db, env, (message) =>
    logger.error({ component: "heartbeat" }, message),
  );
  if (mode === "sqlite") {
    const { startSqliteWorker } = await import("./sqlite.js");
    const worker = startSqliteWorker(env, concurrency);
    const stopRetention = startRetention(env, { ...dirs, live: async () => sqliteLive(db) });
    logger.info("conveyor worker ready");
    return {
      mode,
      stop: () => {
        stopRetention();
        return stopAfter(stopHeartbeat, worker);
      },
    };
  }
  const { startRedisWorker } = await import("./index.js");
  const worker = startRedisWorker(env);
  const stopRetention = startRetention(env, { ...dirs, live: worker.live });
  return {
    mode,
    stop: () => {
      stopRetention();
      return stopAfter(stopHeartbeat, worker);
    },
  };
}

if (import.meta.main) {
  const started = await startWorker(process.env).catch((err: unknown) => {
    console.error(err instanceof Error ? err.message : String(err));
    process.exit(1);
  });
  for (const signal of ["SIGTERM", "SIGINT"] as const) {
    process.once(signal, () => {
      logger.info(`${signal}: releasing running jobs`);
      void started.stop().then(() => process.exit(0));
    });
  }
}
