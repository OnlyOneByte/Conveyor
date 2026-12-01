import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { closeDb, dbRecordJob, openDb } from "@conveyor/shared/db";
import Fastify from "fastify";
import { afterClosing } from "../../test/helpers/close-app.ts";
import { registerArtifactRoute } from "./job-common.js";

const dir = realpathSync(mkdtempSync(join(tmpdir(), "conveyor-job-artifact-")));
const dataDir = join(dir, "data");
const previous = { db: process.env.DB_PATH, data: process.env.DATA_DIR };
const app = Fastify();
let base = "";

const get = (path: string) => fetch(`${base}${path}`);

const settled = (id: string, gcodePath?: string) =>
  dbRecordJob(openDb(), {
    id,
    generatorId: "gridfinity",
    printerId: "klipper-garage",
    profileId: "orca/klipper-pla-0.2",
    state: "done",
    gcodePath,
  });

beforeAll(async () => {
  process.env.DB_PATH = join(dir, "conveyor.db");
  process.env.DATA_DIR = dataDir;
  mkdirSync(dataDir);
  openDb();
  registerArtifactRoute(app);
  base = await app.listen({ host: "127.0.0.1", port: 0 });
});

afterAll(async () => {
  await afterClosing(app, async () => {
    closeDb();
    if (previous.db === undefined) delete process.env.DB_PATH;
    else process.env.DB_PATH = previous.db;
    if (previous.data === undefined) delete process.env.DATA_DIR;
    else process.env.DATA_DIR = previous.data;
    rmSync(dir, { recursive: true, force: true });
  });
});

describe("GET /jobs/:id/artifact/:kind", () => {
  test("streams a settled job's gcode as a named attachment", async () => {
    const workDir = join(dataDir, "printed");
    mkdirSync(workDir);
    writeFileSync(join(workDir, "model.gcode"), "G28\n");
    settled("printed", join(workDir, "model.gcode"));
    const res = await get("/jobs/printed/artifact/gcode");
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("text/x.gcode");
    expect(res.headers.get("content-length")).toBe("4");
    expect(res.headers.get("content-disposition")).toBe('attachment; filename="model.gcode"');
    expect(await res.text()).toBe("G28\n");
  });

  test("the engine log downloads as plain text", async () => {
    const workDir = join(dataDir, "logged");
    mkdirSync(workDir, { recursive: true });
    writeFileSync(join(workDir, "engine.log"), "$ orca-slicer\n[exited 0]\n");
    settled("logged");
    const res = await get("/jobs/logged/artifact/log");
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("text/plain; charset=utf-8");
    expect(res.headers.get("content-disposition")).toBe('attachment; filename="engine.log"');
    expect(await res.text()).toBe("$ orca-slicer\n[exited 0]\n");
  });

  test("an artifact kind other than model, gcode or log is a 404", async () => {
    const res = await get("/jobs/printed/artifact/config");
    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({ error: "unknown artifact kind config" });
  });

  test("an artifact error keeps its own status and message", async () => {
    const res = await get("/jobs/never-ran/artifact/model");
    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({ error: "no settled job with id never-ran" });
  });
});
