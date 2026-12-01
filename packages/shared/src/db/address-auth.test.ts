import type { Database } from "bun:sqlite";
import { afterEach, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  closeDb,
  dbGetPrinter,
  dbGetPrinterSecrets,
  dbListPrinters,
  dbUpsertPrinter,
  openDb,
  PrinterSecretsWriteError,
} from "./index.ts";

let db: Database | undefined;
let dir = "";
afterEach(() => {
  db?.close();
  db = undefined;
  if (dir) rmSync(dir, { recursive: true, force: true });
  dir = "";
});

const ADDRESS = "http://admin:S3cretProxyPass@10.0.0.7:7125";
const printer = (address: string, secrets?: Record<string, string> | null) => ({
  id: "p1",
  transportId: "moonraker",
  name: "p1",
  address,
  ...(secrets === undefined ? {} : { secrets }),
});
const secretsOf = (d: Database) => {
  const read = dbGetPrinterSecrets(d, "p1");
  return read.ok ? read.value : "unreadable";
};

test("keeps the password out of the stored and listed address, encrypted in its secrets", () => {
  db = openDb(":memory:", {});
  dbUpsertPrinter(db, printer(ADDRESS, { apiKey: "k" }));
  expect(dbGetPrinter(db, "p1")?.address).toBe("http://10.0.0.7:7125");
  expect(JSON.stringify(dbListPrinters(db))).not.toContain("S3cretProxyPass");
  const row = db.query<{ address: string; secrets_json: string }, []>(
    "SELECT address, secrets_json FROM printers WHERE id = 'p1'",
  );
  expect(JSON.stringify(row.get())).not.toContain("S3cretProxyPass");
  expect(secretsOf(db)).toEqual({ apiKey: "k", addressAuth: "admin:S3cretProxyPass" });
});

test("saving the listed address again keeps the password", () => {
  db = openDb(":memory:", {});
  dbUpsertPrinter(db, printer(ADDRESS));
  dbUpsertPrinter(db, printer("http://10.0.0.7:7125"));
  expect(secretsOf(db)).toEqual({ addressAuth: "admin:S3cretProxyPass" });
});

test("a new host doesn't inherit the password", () => {
  const opened = openDb(":memory:", {});
  db = opened;
  dbUpsertPrinter(opened, printer(ADDRESS));
  expect(() => dbUpsertPrinter(opened, printer("http://10.0.0.8:7125"))).toThrow(
    PrinterSecretsWriteError,
  );
});

test("clearing the secrets while giving a password keeps only that password", () => {
  db = openDb(":memory:", {});
  dbUpsertPrinter(db, printer("10.0.0.7:7125", { apiKey: "k" }));
  dbUpsertPrinter(db, printer("u:p@10.0.0.7:7125", null));
  expect(secretsOf(db)).toEqual({ addressAuth: "u:p" });
});

test("opening a database moves a stored password out of the address", () => {
  dir = mkdtempSync(join(tmpdir(), "conveyor-address-auth-"));
  const path = join(dir, "conveyor.db");
  const first = openDb(path, {});
  dbUpsertPrinter(first, printer("10.0.0.7:7125", { apiKey: "k" }));
  first.query("UPDATE printers SET address = ? WHERE id = 'p1'").run(ADDRESS);
  closeDb();
  db = openDb(path, {});
  expect(dbGetPrinter(db, "p1")?.address).toBe("http://10.0.0.7:7125");
  expect(secretsOf(db)).toEqual({ apiKey: "k", addressAuth: "admin:S3cretProxyPass" });
});
