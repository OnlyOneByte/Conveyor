import { afterEach, beforeEach, expect, test } from "bun:test";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import type { PrintStatus } from "@conveyor/shared";
import { claimJob, markSubmitted, releaseLease, takePrinterSlot } from "@conveyor/shared/queue";
import {
  cleanup,
  db,
  dir,
  enqueue,
  jobDir,
  logs,
  row,
  setup,
  start,
  uid,
  until,
} from "../test/helpers/loop-harness";

beforeEach(setup);
afterEach(cleanup);

test("a job whose work folder can't be made fails once, with the real error", async () => {
  const dataDir = join(dir, "not-a-folder");
  writeFileSync(dataDir, "a file where the data folder should be\n");
  const timing = { leaseMs: 200, backoffBaseMs: 10, now: Date.now };
  const { h } = start({}, { dataDir, timing });
  enqueue("a");
  await until(() => row("a").state === "failed");
  expect(row("a")).toMatchObject({ attempts: 1, lease_owner: null });
  const error = JSON.parse(String(row("a").error_json));
  expect(error.stage).toBe("generator");
  expect(error.reason).toStartWith("couldn't set up the job's work folder: ");
  expect(error.reason).toContain("ENOTDIR");
  expect(h.generated).toBe(0);
});

test("a job already printing resumes past a broken work folder, and keeps its printer", async () => {
  enqueue("a");
  const lease = claimJob(db, "gone")?.lease;
  if (!lease) throw new Error("not claimed");
  db.query(`UPDATE jobs SET state = 'slicing' WHERE id = '${uid("a")}'`).run();
  takePrinterSlot(db, lease);
  markSubmitted(db, lease, { transportId: "tr", printerId: "p1", ref: "model.gcode" });
  releaseLease(db, lease);
  writeFileSync(jobDir("a"), "a file where job a's folder should be\n");
  let finish = () => {};
  const finished = new Promise<void>((resolve) => {
    finish = resolve;
  });
  async function* printing(): AsyncIterable<PrintStatus> {
    yield { state: "printing" };
    await finished;
    yield { state: "done" };
  }
  const { h } = start({ status: printing });
  await until(() => row("a").state === "printing");
  enqueue("b");
  await until(() => row("b").state === "slicing");
  await Bun.sleep(200);
  expect(row("a").state).toBe("printing");
  expect(h.submits).toBe(0);
  expect(logs.some((line) => line.endsWith("resuming anyway"))).toBe(true);
  finish();
  await until(() => row("a").state === "done" && row("b").state === "done");
  expect(h.submits).toBe(1);
});
