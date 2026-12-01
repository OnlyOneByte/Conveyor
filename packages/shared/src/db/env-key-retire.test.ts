import type { Database } from "bun:sqlite";
import { afterEach, expect, test } from "bun:test";
import { dbGetPrinterSecrets, dbUpsertPrinter, openDb, retireEnvMoonrakerKey } from "./index.ts";

let db: Database | undefined;
afterEach(() => db?.close());

const printer = (id: string, transportId: string, secrets?: Record<string, string>) => ({
  id,
  transportId,
  name: id,
  address: `10.0.0.${id.length}:7125`,
  ...(secrets ? { secrets } : {}),
});

const secretsOf = (d: Database, id: string) => {
  const read = dbGetPrinterSecrets(d, id);
  return read.ok ? read.value : "unreadable";
};

test("saves the env key once on each Moonraker printer that has no key of its own", () => {
  db = openDb(":memory:", {});
  dbUpsertPrinter(db, printer("bare", "moonraker"));
  dbUpsertPrinter(db, printer("own", "moonraker", { apiKey: "own-key" }));
  dbUpsertPrinter(db, printer("other", "moonraker", { proxyToken: "t" }));
  dbUpsertPrinter(db, printer("elegoo", "elegoo"));
  const adopted = retireEnvMoonrakerKey(db, "env-key") ?? [];
  expect(adopted).toEqual(expect.arrayContaining(["bare", "other"]));
  expect(adopted).not.toContain("own");
  expect(adopted).not.toContain("elegoo");
  expect(secretsOf(db, "bare")).toEqual({ apiKey: "env-key" });
  expect(secretsOf(db, "own")).toEqual({ apiKey: "own-key" });
  expect(secretsOf(db, "other")).toEqual({ proxyToken: "t", apiKey: "env-key" });
  expect(secretsOf(db, "elegoo")).toBeUndefined();
});

test("leaves a printer with a legacy moonrakerApiKey on its own key", () => {
  db = openDb(":memory:", {});
  dbUpsertPrinter(db, printer("legacy", "moonraker", { moonrakerApiKey: "own" }));
  expect(retireEnvMoonrakerKey(db, "env")).not.toContain("legacy");
  expect(secretsOf(db, "legacy")).toEqual({ moonrakerApiKey: "own" });
});

test("never gives the env key to a printer added after it was retired", () => {
  db = openDb(":memory:", {});
  expect(retireEnvMoonrakerKey(db, "env-key")).not.toBeNull();
  dbUpsertPrinter(db, printer("later", "moonraker"));
  expect(retireEnvMoonrakerKey(db, "env-key")).toBeNull();
  expect(secretsOf(db, "later")).toBeUndefined();
});

test("retires the env key on the first start even when it isn't set", () => {
  db = openDb(":memory:", {});
  dbUpsertPrinter(db, printer("bare", "moonraker"));
  expect(retireEnvMoonrakerKey(db, undefined)).toEqual([]);
  expect(retireEnvMoonrakerKey(db, "set-later")).toBeNull();
  expect(secretsOf(db, "bare")).toBeUndefined();
});
