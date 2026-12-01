import type { Database } from "bun:sqlite";
import { afterEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openDb } from "@conveyor/shared/db";
import { moveRedisQueue, REDIS_IMPORT_KEY, type ReadRedis } from "./redis-import";

const cleanups: (() => void)[] = [];
afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup();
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

describe("the first start of an install", () => {
  const never: ReadRedis = async () => {
    throw new Error("Redis was read");
  };
  const unreachable: ReadRedis = async () => {
    throw new Error("connect ECONNREFUSED 127.0.0.1:6379");
  };

  test("that ran Redis refuses to start while REDIS_URL is unset, and moves nothing", async () => {
    const db = database();
    markRanRedis(db);
    const refused = await moveRedisQueue(db, {}, said().log, never);
    expect(refused).toStartWith(
      "refusing to start: this install ran the Redis queue, and its jobs haven't been moved to SQLite yet, but REDIS_URL is unset.",
    );
    expect(refused).toContain("Set REDIS_URL for the worker to the Redis the old release used");
    expect(refused).not.toContain("docker compose --profile redis up -d redis");
    expect(metaOf(db, REDIS_IMPORT_KEY)).toBeUndefined();
  });

  test("that ran Redis refuses to start while Redis can't be reached", async () => {
    const db = database();
    markRanRedis(db);
    const refused = await moveRedisQueue(
      db,
      { REDIS_URL: "redis://redis:6379" },
      said().log,
      unreachable,
    );
    expect(refused).toContain("but Redis can't be reached (connect ECONNREFUSED 127.0.0.1:6379)");
    expect(metaOf(db, REDIS_IMPORT_KEY)).toBeUndefined();
  });

  test("that never ran Redis starts without it, and never looks again", async () => {
    for (const env of [{}, { REDIS_URL: "redis://redis:6379" }]) {
      const db = database();
      const { lines, log } = said();
      expect(await moveRedisQueue(db, env, log, unreachable)).toBeNull();
      expect(metaOf(db, REDIS_IMPORT_KEY)).toBeDefined();
      expect(await moveRedisQueue(db, { REDIS_URL: "redis://redis:6379" }, log, never)).toBeNull();
      expect(lines.length).toBe(env.REDIS_URL ? 1 : 0);
    }
  });
});
