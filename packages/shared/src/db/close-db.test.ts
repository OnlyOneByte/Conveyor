import { afterEach, describe, expect, test } from "bun:test";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { closeDb, openDb } from "./index.ts";

const dirs: string[] = [];
afterEach(() => {
  closeDb();
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

const fresh = () => {
  const dir = mkdtempSync(join(tmpdir(), "conveyor-close-db-"));
  dirs.push(dir);
  return dir;
};

describe("closeDb", () => {
  test("closes the database openDb opened, so the next openDb opens it again", () => {
    const path = join(fresh(), "conveyor.db");
    const db = openDb(path, {});
    closeDb();
    expect(() => db.query("SELECT 1").get()).toThrow();
    const again = openDb(path, {});
    expect(again).not.toBe(db);
    expect(again.query<{ one: number }, []>("SELECT 1 AS one").get()).toEqual({ one: 1 });
  });

  test("opens nothing, wherever DB_PATH points, when no database is open", () => {
    const missing = join(fresh(), "never", "conveyor.db");
    const previous = process.env.DB_PATH;
    process.env.DB_PATH = missing;
    try {
      closeDb();
      closeDb();
    } finally {
      if (previous === undefined) delete process.env.DB_PATH;
      else process.env.DB_PATH = previous;
    }
    expect(existsSync(join(missing, ".."))).toBe(false);
  });
});
