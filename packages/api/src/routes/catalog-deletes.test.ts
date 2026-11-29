import { afterAll, beforeAll, describe, expect, spyOn, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { dbUpsertPrinter, dbUpsertProfile, openDb } from "@conveyor/shared/db";
import { enqueueJob } from "@conveyor/shared/queue";
import { Job } from "bullmq";
import Fastify from "fastify";
import { afterClosing } from "../../test/helpers/close-app.ts";
import { closeQueue } from "../../test/helpers/close-queue.ts";
import { jobQueue } from "../queue.js";
import { registerCatalogRoutes } from "./catalog";
import { countLiveJobs } from "./jobs.js";
import { countLiveJobs as countSqliteLiveJobs } from "./jobs-sqlite.js";

const dir = mkdtempSync(join(tmpdir(), "conveyor-catalog-deletes-"));
const previousDbPath = process.env.DB_PATH;
process.env.DB_PATH = join(dir, "conveyor.db");

const app = Fastify();
let base = "";

const del = async (url: string) => {
  const res = await fetch(`${base}${url}`, { method: "DELETE" });
  return { status: res.status, body: await res.json() };
};
const request = (printerId: string, profileId: string) => ({
  generator: { id: "gridfinity", params: {} },
  printerId,
  profileId,
});
const setState = (jobId: string, state: string) =>
  openDb().query("UPDATE jobs SET state = ? WHERE id = ?").run(state, jobId);
const finish = (jobId: string) => setState(jobId, "done");

beforeAll(async () => {
  const db = openDb();
  dbUpsertPrinter(db, { id: "busy", transportId: "moonraker", name: "Busy", address: "10.0.0.2" });
  dbUpsertProfile(db, {
    id: "custom",
    slicerId: "prusa",
    name: "Custom",
    path: "/profiles/prusa-marlin-pla-0.2",
    gcodeFlavor: "marlin",
  });
  await registerCatalogRoutes(app, countSqliteLiveJobs);
  base = await app.listen({ host: "127.0.0.1", port: 0 });
});

afterAll(async () => {
  try {
    await afterClosing(app, async () => {
      if (previousDbPath === undefined) delete process.env.DB_PATH;
      else process.env.DB_PATH = previousDbPath;
      rmSync(dir, { recursive: true, force: true });
    });
  } finally {
    await closeQueue(process.env.REDIS_URL);
  }
});

describe("DELETE /catalog/printers/:id", () => {
  test("an unknown printer is a 404", async () => {
    expect(await del("/catalog/printers/ghost")).toEqual({
      status: 404,
      body: { error: "unknown printer ghost" },
    });
  });

  test("a printer a queued job uses is a 409 until the job finishes", async () => {
    enqueueJob(openDb(), { id: "printer-job", request: request("busy", "prusa/klipper-pla-0.2") });
    expect(await del("/catalog/printers/busy")).toEqual({
      status: 409,
      body: { error: "printer busy is used by 1 queued or running job(s)" },
    });
    finish("printer-job");
    expect((await del("/catalog/printers/busy")).status).toBe(200);
    expect((await del("/catalog/printers/busy")).status).toBe(404);
  });

  test.each(["generating", "slicing", "transferring", "printing"])(
    "a printer a %s job uses is a 409",
    async (state) => {
      const db = openDb();
      dbUpsertPrinter(db, {
        id: "running",
        transportId: "moonraker",
        name: "R",
        address: "10.0.0.3",
      });
      enqueueJob(db, {
        id: `running-${state}`,
        request: request("running", "prusa/klipper-pla-0.2"),
      });
      setState(`running-${state}`, state);
      expect((await del("/catalog/printers/running")).status).toBe(409);
      finish(`running-${state}`);
    },
  );
});

describe("DELETE /catalog/profiles/:id", () => {
  test("an unknown profile is a 404", async () => {
    expect((await del("/catalog/profiles/ghost")).status).toBe(404);
  });

  test("a bundled profile is a 409 and stays listed", async () => {
    expect(await del("/catalog/profiles/orca%2Fklipper-pla-0.2")).toEqual({
      status: 409,
      body: { error: "profile orca/klipper-pla-0.2 is bundled and cannot be deleted" },
    });
    const listed = await (await fetch(`${base}/catalog/profiles`)).json();
    expect(listed).toContainEqual(expect.objectContaining({ id: "orca/klipper-pla-0.2" }));
  });

  test("a profile a queued job uses is a 409 until the job finishes", async () => {
    enqueueJob(openDb(), { id: "profile-job", request: request("klipper-garage", "custom") });
    expect(await del("/catalog/profiles/custom")).toEqual({
      status: 409,
      body: { error: "profile custom is used by 1 queued or running job(s)" },
    });
    finish("profile-job");
    expect((await del("/catalog/profiles/custom")).status).toBe(200);
  });

  test.each(["generating", "slicing", "transferring", "printing"])(
    "a profile a %s job uses is a 409",
    async (state) => {
      const db = openDb();
      const id = `running-profile-${state}`;
      dbUpsertProfile(db, {
        id,
        slicerId: "prusa",
        name: "Running",
        path: "/profiles/prusa-marlin-pla-0.2",
        gcodeFlavor: "marlin",
      });
      enqueueJob(db, { id: `profile-${state}`, request: request("klipper-garage", id) });
      setState(`profile-${state}`, state);
      expect(await del(`/catalog/profiles/${id}`)).toEqual({
        status: 409,
        body: { error: `profile ${id} is used by 1 queued or running job(s)` },
      });
    },
  );
});

describe("countLiveJobs on the Redis queue", () => {
  test("counts queued and running BullMQ jobs, and nothing that finished", async () => {
    const byState: Record<string, Job[]> = {
      waiting: [new Job(jobQueue, "job", request("p1", "orca/klipper-pla-0.2"), {}, "a")],
      active: [new Job(jobQueue, "job", request("p1", "custom"), {}, "b")],
      delayed: [new Job(jobQueue, "job", request("p2", "custom"), {}, "c")],
      completed: [new Job(jobQueue, "job", request("p3", "custom"), {}, "d")],
    };
    const getJobs = spyOn(jobQueue, "getJobs").mockImplementation(async (types) =>
      [types ?? []].flat().flatMap((type) => byState[type] ?? []),
    );
    try {
      expect(await countLiveJobs("printerId", "p1")).toBe(2);
      expect(await countLiveJobs("printerId", "p2")).toBe(1);
      expect(await countLiveJobs("profileId", "custom")).toBe(2);
      expect(await countLiveJobs("printerId", "p3")).toBe(0);
    } finally {
      getJobs.mockRestore();
    }
  });
});
