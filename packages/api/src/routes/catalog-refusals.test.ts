import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { closeDb, dbUpsertProfile, openDb } from "@conveyor/shared/db";
import { DEFAULT_TIMING, enqueueJob } from "@conveyor/shared/queue";
import Fastify from "fastify";
import { afterClosing } from "../../test/helpers/close-app.ts";
import { registerCatalogRoutes } from "./catalog.js";
import { countLiveJobs, liveJobCounts } from "./jobs-sqlite.js";

const dir = mkdtempSync(join(tmpdir(), "conveyor-catalog-refusals-"));
const root = join(dir, "profiles");
const previous = { db: process.env.DB_PATH, root: process.env.CONVEYOR_PROFILES_ROOT };
const app = Fastify();
let base = "";

const put = (url: string, payload: unknown) =>
  fetch(`${base}${url}`, {
    method: "PUT",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(payload),
  });

const printer = (overrides: Record<string, unknown> = {}) => ({
  id: "refusals-printer",
  transportId: "moonraker",
  name: "Refusals Printer",
  address: "127.0.0.1:7125",
  ...overrides,
});

beforeAll(async () => {
  process.env.DB_PATH = join(dir, "conveyor.db");
  mkdirSync(join(root, "orca-broken"), { recursive: true });
  for (const name of ["machine", "process", "filament"])
    writeFileSync(join(root, "orca-broken", `${name}.json`), "{");
  process.env.CONVEYOR_PROFILES_ROOT = root;
  openDb();
  await registerCatalogRoutes(app, countLiveJobs);
  base = await app.listen({ host: "127.0.0.1", port: 0 });
});

afterAll(async () => {
  await afterClosing(app, async () => {
    closeDb();
    if (previous.db === undefined) delete process.env.DB_PATH;
    else process.env.DB_PATH = previous.db;
    if (previous.root === undefined) delete process.env.CONVEYOR_PROFILES_ROOT;
    else process.env.CONVEYOR_PROFILES_ROOT = previous.root;
    rmSync(dir, { recursive: true, force: true });
  });
});

describe("PUT /catalog/printers refusing a secrets write", () => {
  test("a 17th secret is a 400 on the secrets field", async () => {
    const sixteen = Object.fromEntries(Array.from({ length: 16 }, (_, i) => [`k${i}`, "v"]));
    expect((await put("/catalog/printers", printer({ secrets: sixteen }))).status).toBe(200);
    const refused = await put("/catalog/printers", printer({ secrets: { one: "too-many" } }));
    expect([refused.status, await refused.json()]).toEqual([
      400,
      {
        error: "secrets: at most 16 secrets per printer, counting the ones already stored",
        field: "secrets",
      },
    ]);
  });

  test("a new address without the secrets again is a 409 on the secrets field", async () => {
    const moved = { id: "refusals-moved" };
    const saved = await put("/catalog/printers", printer({ ...moved, secrets: { apiKey: "k" } }));
    expect(saved.status).toBe(200);
    const refused = await put(
      "/catalog/printers",
      printer({ ...moved, address: "127.0.0.1:7126" }),
    );
    expect(refused.status).toBe(409);
    expect(await refused.json()).toEqual({
      error: expect.stringContaining("Enter them again, or clear the saved secrets"),
      field: "secrets",
    });
  });
});

describe("GET /catalog/profiles/:id/content of a broken bundle", () => {
  test("bundled Orca documents that don't validate are a 409 naming the bundle", async () => {
    dbUpsertProfile(openDb(), {
      id: "orca-broken",
      slicerId: "orca",
      name: "Broken",
      path: "/profiles/orca-broken",
      gcodeFlavor: "klipper",
    });
    const res = await fetch(`${base}/catalog/profiles/orca-broken/content`);
    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({ error: expect.stringMatching(/^bundled /) });
  });
});

describe("liveJobCounts", () => {
  test("counts the live jobs by state", async () => {
    expect(await liveJobCounts()).toEqual({});
    enqueueJob(
      openDb(),
      {
        id: "live-1",
        request: {
          generator: { id: "gridfinity", params: {} },
          printerId: "refusals-printer",
          profileId: "orca/klipper-pla-0.2",
        },
      },
      DEFAULT_TIMING,
    );
    expect(await liveJobCounts()).toEqual({ queued: 1 });
  });
});
