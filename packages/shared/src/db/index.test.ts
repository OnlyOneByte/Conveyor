import { afterEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { note, noteText } from "../job-notes.js";
import {
  dbDeletePrinter,
  dbDeleteProfile,
  dbGetJob,
  dbListPrinters,
  dbListProfiles,
  dbRecordJob,
  dbResolveJobTarget,
  openDb,
} from "./index";
import { DEFAULT_PRINTERS, DEFAULT_PROFILES } from "./seed";

const dirs: string[] = [];
const DEMO = { CONVEYOR_SEED_DEMO_PRINTERS: "1" };

function freshPath(): string {
  const dir = mkdtempSync(join(tmpdir(), "conveyor-db-"));
  dirs.push(dir);
  return join(dir, "conveyor.db");
}

function reopen(path: string) {
  openDb(freshPath()).close();
  return openDb(path);
}

afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe("openDb seeding", () => {
  test("a fresh production database gets the bundled profiles and no printers", () => {
    const db = openDb(freshPath(), {});
    expect(dbListPrinters(db)).toEqual([]);
    expect(dbListProfiles(db)).toHaveLength(DEFAULT_PROFILES.length);
  });

  test("CONVEYOR_SEED_DEMO_PRINTERS=1 seeds the demo printers too", () => {
    const db = openDb(freshPath(), DEMO);
    const ids = (list: { id: string }[]) => list.map((p) => p.id).sort();
    expect(ids(dbListPrinters(db))).toEqual(ids(DEFAULT_PRINTERS));
    expect(dbListProfiles(db)).toHaveLength(DEFAULT_PROFILES.length);
  });

  test("only the exact value 1 turns the demo printers on", () => {
    for (const value of ["", "0", "true", "yes"]) {
      const db = openDb(freshPath(), { CONVEYOR_SEED_DEMO_PRINTERS: value });
      expect(dbListPrinters(db)).toEqual([]);
    }
  });

  test("reopens cleanly after every printer is deleted and keeps zero printers", () => {
    const path = freshPath();
    const db = openDb(path);
    for (const p of dbListPrinters(db)) dbDeletePrinter(db, p.id);

    const reopened = reopen(path);
    expect(dbListPrinters(reopened)).toEqual([]);
    expect(dbListProfiles(reopened)).toHaveLength(DEFAULT_PROFILES.length);
    expect(dbResolveJobTarget(reopened, DEFAULT_PRINTERS[0].id, DEFAULT_PROFILES[0].id)).toBeNull();
  });

  test("never reseeds after every printer and profile is deleted", () => {
    const path = freshPath();
    const db = openDb(path);
    for (const p of dbListPrinters(db)) dbDeletePrinter(db, p.id);
    for (const p of dbListProfiles(db)) dbDeleteProfile(db, p.id);

    const reopened = reopen(path);
    expect(dbListPrinters(reopened)).toEqual([]);
    expect(dbListProfiles(reopened)).toEqual([]);
  });

  test("recovers a database already left with profiles but no printers", () => {
    const path = freshPath();
    const db = openDb(path);
    for (const p of dbListPrinters(db)) dbDeletePrinter(db, p.id);
    db.exec("DROP TABLE meta");

    const reopened = reopen(path);
    expect(dbListPrinters(reopened)).toEqual([]);
    expect(dbListProfiles(reopened)).toHaveLength(DEFAULT_PROFILES.length);
  });

  test("boots an old database with printers but no profiles without seeding", () => {
    const path = freshPath();
    const db = openDb(path, DEMO);
    for (const p of dbListProfiles(db)) dbDeleteProfile(db, p.id);
    db.exec("DROP TABLE meta");

    const reopened = reopen(path);
    expect(
      dbListPrinters(reopened)
        .map((p) => p.id)
        .sort(),
    ).toEqual(DEFAULT_PRINTERS.map((p) => p.id).sort());
    expect(dbListProfiles(reopened)).toEqual([]);
  });

  test("three processes opening one new database at once all succeed and seed once", async () => {
    const path = freshPath();
    const startAt = Date.now() + 1500;
    const script = `import { openDb } from ${JSON.stringify(join(import.meta.dir, "index.ts"))};
await Bun.sleep(Math.max(0, ${startAt} - Date.now()));
openDb(${JSON.stringify(path)});`;
    const procs = [0, 1, 2].map(() =>
      Bun.spawn([process.execPath, "-e", script], {
        env: { ...process.env, CONVEYOR_SEED_DEMO_PRINTERS: "1" },
        stdout: "ignore",
        stderr: "pipe",
      }),
    );
    const results = await Promise.all(
      procs.map(async (p) => ({
        code: await p.exited,
        stderr: await new Response(p.stderr).text(),
      })),
    );
    expect(results).toEqual([0, 1, 2].map(() => ({ code: 0, stderr: "" })));

    const db = reopen(path);
    expect(dbListPrinters(db)).toHaveLength(DEFAULT_PRINTERS.length);
    expect(dbListProfiles(db)).toHaveLength(DEFAULT_PROFILES.length);
  }, 30_000);
});

describe("openDb's shared handle", () => {
  test("is opened again when someone closed it, instead of being handed out closed", () => {
    const path = freshPath();
    const first = openDb(path, DEMO);
    expect(openDb(path, DEMO)).toBe(first);
    first.close();
    const again = openDb(path, DEMO);
    expect(again).not.toBe(first);
    expect(dbListPrinters(again)).toHaveLength(DEFAULT_PRINTERS.length);
  });
});

describe("dbRecordJob notes", () => {
  const settled = {
    id: "job-1",
    generatorId: "gen",
    printerId: "p1",
    profileId: "prof",
    state: "canceled",
    stage: "transport",
  } as const;

  test("a canceled job keeps its notes apart from the error", () => {
    const db = openDb(":memory:");
    dbRecordJob(db, { ...settled, notes: noteText(note("workDirNotRemoved", "EACCES")) });
    const job = dbGetJob(db, "job-1");
    expect(job?.notes).toBe("work dir not removed: EACCES");
    expect(job?.error).toBeUndefined();
  });

  test("re-recording a job replaces its notes", () => {
    const db = openDb(":memory:");
    dbRecordJob(db, { ...settled, notes: noteText(note("canceledOnPrinter")) });
    dbRecordJob(db, settled);
    expect(dbGetJob(db, "job-1")?.notes).toBeUndefined();
  });
});
