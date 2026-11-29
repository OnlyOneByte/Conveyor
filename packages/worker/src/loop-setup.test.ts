import { afterEach, beforeEach, expect, test } from "bun:test";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { cleanup, dir, enqueue, row, setup, start, until } from "../test/helpers/loop-harness";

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
