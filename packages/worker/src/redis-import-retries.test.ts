import { afterEach, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  dbClaimRetry,
  dbListNeedsYou,
  dbRecordJob,
  dbRetriedBy,
  openDb,
} from "@conveyor/shared/db";
import { importRedisQueue, REDIS_IMPORT_KEY } from "./redis-import";

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

const request = {
  generator: { id: "gridfinity", params: {} },
  printerId: "klipper-garage",
  profileId: "orca/klipper-pla-0.2",
};

test("a retry the old api claimed but never queued is released, so the original is back in Needs you", () => {
  const dir = mkdtempSync(join(tmpdir(), "conveyor-redis-import-retries-"));
  dirs.push(dir);
  const db = openDb(join(dir, "conveyor.db"));
  try {
    for (const id of ["lost", "moved", "settled"])
      dbRecordJob(db, {
        id,
        generatorId: "gridfinity",
        printerId: "p",
        profileId: "q",
        state: "failed",
      });
    dbRecordJob(db, {
      id: "settled-retry",
      generatorId: "gridfinity",
      printerId: "p",
      profileId: "q",
      state: "done",
    });
    expect(dbClaimRetry(db, "lost", "never-queued")).toBe(true);
    expect(dbClaimRetry(db, "moved", "in-redis")).toBe(true);
    expect(dbClaimRetry(db, "settled", "settled-retry")).toBe(true);

    const counts = importRedisQueue(
      db,
      [{ id: "in-redis", state: "waiting", data: request, timestamp: 1, canceled: false }],
      2,
    );

    expect(counts).toMatchObject({ queued: 1, released: 1 });
    expect(dbRetriedBy(db, "lost")).toBeNull();
    expect(dbRetriedBy(db, "moved")).toBe("in-redis");
    expect(dbRetriedBy(db, "settled")).toBe("settled-retry");
    expect(dbListNeedsYou(db).map((job) => job.id)).toEqual(["lost"]);
    const meta = db
      .query<{ value: string }, [string]>("SELECT value FROM meta WHERE key = ?")
      .get(REDIS_IMPORT_KEY);
    expect(JSON.parse(meta?.value ?? "{}")).toMatchObject({ released: 1 });
  } finally {
    db.close();
  }
});
