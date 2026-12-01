import type { Database } from "bun:sqlite";
import { z } from "zod";
import { splitUserinfo, urlStillHasUserinfo } from "../address.js";
import { readJson } from "./json.js";
import { dbGetPrinterSecrets, sealPrinterSecrets } from "./printer-secrets.js";

export const MAX_PRINTER_SECRETS = 16;
export const ADDRESS_AUTH = "addressAuth";

export type PrinterSecretsPatch = Record<string, string | null>;

export interface PrinterInput {
  id: string;
  transportId: string;
  name: string;
  address: string;
  secrets?: PrinterSecretsPatch | null;
  allowedGenerators?: string[];
}

export class PrinterSecretsWriteError extends Error {
  override name = "PrinterSecretsWriteError";
  constructor(
    readonly kind:
      | "TooManySecrets"
      | "StoredSecretsUnreadable"
      | "SecretsNeedReentry"
      | "AddressHoldsPassword",
    message: string,
  ) {
    super(message);
  }
}

export interface Printer extends Omit<PrinterInput, "secrets"> {
  hasSecrets: boolean;
  lastSeenAt?: number;
  lastCheckedAt?: number;
  unreadable?: "allowedGenerators"[];
  hold?: { jobId: string; reason: string; at: number };
}

export interface PrinterCheck {
  at: number;
  reachable: boolean;
}

interface PrinterRow {
  id: string;
  transport_id: string;
  name: string;
  address: string;
  secrets_json: string | null;
  allowed_generators_json: string | null;
  last_seen_at: number | null;
  last_checked_at: number | null;
  hold_job_id: string | null;
  hold_reason: string | null;
  hold_at: number | null;
}

const allowedGeneratorsSchema = z.array(z.string());
const warnedUnreadable = new Set<string>();

function allowedGeneratorsOf(r: PrinterRow): Pick<Printer, "allowedGenerators" | "unreadable"> {
  if (r.allowed_generators_json === null) return { allowedGenerators: undefined };
  const read = readJson(r.allowed_generators_json);
  const parsed = allowedGeneratorsSchema.safeParse(read.ok ? read.value : null);
  if (parsed.success) return { allowedGenerators: parsed.data };
  if (!warnedUnreadable.has(r.id)) {
    warnedUnreadable.add(r.id);
    console.warn(
      `[printers] printer ${r.id} has an unreadable allowed_generators_json column; it takes no jobs until it is saved again`,
    );
  }
  return { allowedGenerators: [], unreadable: ["allowedGenerators"] };
}

function rowToPrinter(r: PrinterRow): Printer {
  return {
    id: r.id,
    transportId: r.transport_id,
    name: r.name,
    address: r.address,
    hasSecrets: r.secrets_json !== null,
    ...allowedGeneratorsOf(r),
    lastSeenAt: r.last_seen_at ?? undefined,
    lastCheckedAt: r.last_checked_at ?? undefined,
    ...(r.hold_job_id
      ? { hold: { jobId: r.hold_job_id, reason: r.hold_reason ?? "", at: r.hold_at ?? 0 } }
      : {}),
  };
}

export function dbGetPrinter(db: Database, id: string): Printer | undefined {
  const r = db.query<PrinterRow, [string]>("SELECT * FROM printers WHERE id = ?").get(id);
  return r ? rowToPrinter(r) : undefined;
}

export function dbListPrinters(db: Database): Printer[] {
  return db.query<PrinterRow, []>("SELECT * FROM printers ORDER BY name").all().map(rowToPrinter);
}

function mergedSecrets(
  db: Database,
  id: string,
  patch: PrinterSecretsPatch,
  fresh: boolean,
): string | null {
  const stored = fresh ? { ok: true as const, value: {} } : dbGetPrinterSecrets(db, id);
  if (!stored.ok) {
    throw new PrinterSecretsWriteError(
      "StoredSecretsUnreadable",
      `printer ${id}'s stored secrets can't be read, so they can't be updated; clear its saved secrets and enter them again`,
    );
  }
  const merged = { ...stored.value };
  for (const [key, value] of Object.entries(patch)) {
    if (value === null) delete merged[key];
    else merged[key] = value;
  }
  if (Object.keys(merged).length > MAX_PRINTER_SECRETS) {
    throw new PrinterSecretsWriteError(
      "TooManySecrets",
      `secrets: at most ${MAX_PRINTER_SECRETS} secrets per printer, counting the ones already stored`,
    );
  }
  return Object.keys(merged).length === 0 ? null : sealPrinterSecrets(db, id, merged);
}

export function dbUpsertPrinter(db: Database, p: PrinterInput): void {
  db.transaction(() => upsertPrinter(db, p)).immediate();
}

function movedWithSecrets(db: Database, p: PrinterInput): boolean {
  const before = db
    .query<Pick<PrinterRow, "address" | "transport_id" | "secrets_json">, [string]>(
      "SELECT address, transport_id, secrets_json FROM printers WHERE id = ?",
    )
    .get(p.id);
  if (before === null || before.secrets_json === null) return false;
  return before.address !== p.address || before.transport_id !== p.transportId;
}

function withAddressAuth(input: PrinterInput): { p: PrinterInput; clear: boolean } {
  const { address, userinfo } = splitUserinfo(input.address);
  if (urlStillHasUserinfo(address)) {
    throw new PrinterSecretsWriteError(
      "AddressHoldsPassword",
      "the address still carries a user name or password Conveyor can't separate; write it as user:password@host",
    );
  }
  if (userinfo === undefined) return { p: { ...input, address }, clear: false };
  const secrets = { ...input.secrets, [ADDRESS_AUTH]: userinfo };
  return { p: { ...input, address, secrets }, clear: input.secrets === null };
}

function upsertPrinter(db: Database, input: PrinterInput): void {
  const { p, clear } = withAddressAuth(input);
  const moved = movedWithSecrets(db, p);
  const resent =
    p.secrets === null || (p.secrets !== undefined && Object.keys(p.secrets).length > 0);
  if (moved && !resent) {
    throw new PrinterSecretsWriteError(
      "SecretsNeedReentry",
      "The address or printer software changed, so the saved secrets won't be sent to it. Enter them again, or clear the saved secrets to save without them.",
    );
  }
  const secrets = p.secrets ? mergedSecrets(db, p.id, p.secrets, moved || clear) : null;
  db.prepare(
    `INSERT INTO printers (id, transport_id, name, address, secrets_json, allowed_generators_json, created_at)
     VALUES (?,?,?,?,?,?,?)
     ON CONFLICT(id) DO UPDATE SET
       transport_id=excluded.transport_id, name=excluded.name,
       address=excluded.address,
       secrets_json=IIF(?, excluded.secrets_json, printers.secrets_json),
       allowed_generators_json=excluded.allowed_generators_json`,
  ).run(
    p.id,
    p.transportId,
    p.name,
    p.address,
    secrets,
    p.allowedGenerators ? JSON.stringify(p.allowedGenerators) : null,
    Date.now(),
    p.secrets !== undefined,
  );
}

export function dbDeletePrinter(db: Database, id: string): void {
  db.prepare("DELETE FROM printers WHERE id = ?").run(id);
}

export function dbRecordPrinterCheck(db: Database, id: string, check: PrinterCheck): void {
  db.prepare(
    `UPDATE printers SET
       last_checked_at = MAX(COALESCE(last_checked_at, 0), ?1),
       last_seen_at = IIF(?2, MAX(COALESCE(last_seen_at, 0), ?1), last_seen_at)
     WHERE id = ?3`,
  ).run(check.at, check.reachable, id);
}

export function moveAddressUserinfo(db: Database): void {
  const rows = db
    .query<{ id: string; address: string }, []>(
      "SELECT id, address FROM printers WHERE address LIKE '%@%'",
    )
    .all();
  const update = db.prepare("UPDATE printers SET address = ?, secrets_json = ? WHERE id = ?");
  for (const row of rows) {
    const { address, userinfo } = splitUserinfo(row.address);
    if (userinfo === undefined) continue;
    const stored = dbGetPrinterSecrets(db, row.id);
    if (!stored.ok) {
      console.warn(
        `[printers] printer ${row.id} has a password in its address and unreadable secrets; save it again to move the password into its secrets`,
      );
      continue;
    }
    const merged = { ...stored.value, [ADDRESS_AUTH]: userinfo };
    update.run(address, sealPrinterSecrets(db, row.id, merged), row.id);
  }
  stripHandleUserinfo(db);
}

function stripHandleUserinfo(db: Database): void {
  const jobs = db
    .query<{ id: string; print_handle_json: string }, []>(
      "SELECT id, print_handle_json FROM jobs WHERE print_handle_json LIKE '%@%'",
    )
    .all();
  const update = db.prepare("UPDATE jobs SET print_handle_json = ? WHERE id = ?");
  for (const job of jobs) {
    const read = readJson(job.print_handle_json);
    const handle = read.ok ? read.value : undefined;
    if (!handle || typeof handle !== "object" || !("address" in handle)) continue;
    if (typeof handle.address !== "string") continue;
    const { address, userinfo } = splitUserinfo(handle.address);
    if (userinfo === undefined) continue;
    update.run(JSON.stringify({ ...handle, address }), job.id);
  }
}
