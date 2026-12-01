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

test("opening a database strips the password from stored print handles", () => {
  dir = mkdtempSync(join(tmpdir(), "conveyor-address-auth-"));
  const path = join(dir, "conveyor.db");
  const first = openDb(path, {});
  const handle = { transportId: "moonraker", printerId: "p1", ref: "a.gcode", address: ADDRESS };
  first
    .query(
      "INSERT INTO jobs (id, generator_id, state, created_at, updated_at, print_handle_json) VALUES ('j1', 'g', 'printing', 0, 0, ?)",
    )
    .run(JSON.stringify(handle));
  closeDb();
  db = openDb(path, {});
  const row = db
    .query<{ print_handle_json: string }, []>("SELECT print_handle_json FROM jobs WHERE id = 'j1'")
    .get();
  expect(JSON.parse(String(row?.print_handle_json))).toEqual({
    ...handle,
    address: "http://10.0.0.7:7125",
  });
});

test("a row whose secrets can't be read is skipped, and the rows after it still move", () => {
  dir = mkdtempSync(join(tmpdir(), "conveyor-address-auth-"));
  const path = join(dir, "conveyor.db");
  const first = openDb(path, {});
  dbUpsertPrinter(first, { ...printer("10.0.0.6:7125"), id: "a-broken", name: "a" });
  dbUpsertPrinter(first, { ...printer("10.0.0.7:7125"), id: "b-fine", name: "b" });
  first.query("UPDATE printers SET secrets_json = 'v1:garbage' WHERE id = 'a-broken'").run();
  first.query("UPDATE printers SET address = 'u:p@10.0.0.6:7125' WHERE id = 'a-broken'").run();
  first.query("UPDATE printers SET address = 'u:q@10.0.0.7:7125' WHERE id = 'b-fine'").run();
  closeDb();
  db = openDb(path, {});
  expect(dbGetPrinter(db, "a-broken")?.address).toBe("u:p@10.0.0.6:7125");
  expect(dbGetPrinter(db, "b-fine")?.address).toBe("10.0.0.7:7125");
  const read = dbGetPrinterSecrets(db, "b-fine");
  expect(read.ok ? read.value : "unreadable").toEqual({ addressAuth: "u:q" });
});

test.each(["admin:pa#ss@10.0.0.7", "u:p?w@10.0.0.7:7125"])(
  "keeps a password holding # or ? out of the stored address too (%p)",
  (address) => {
    db = openDb(":memory:", {});
    dbUpsertPrinter(db, printer(address));
    expect(dbGetPrinter(db, "p1")?.address).not.toContain("@");
    expect(JSON.stringify(dbListPrinters(db))).not.toMatch(/pa#ss|p\?w/);
  },
);
