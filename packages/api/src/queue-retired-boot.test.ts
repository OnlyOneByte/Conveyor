import { afterAll, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { REDIS_QUEUE_RETIRED } from "@conveyor/shared";
import { inheritedEnv } from "../../shared/test/helpers/env.ts";

const dir = mkdtempSync(join(tmpdir(), "conveyor-api-queue-retired-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

test("the api exits 1 on CONVEYOR_QUEUE=redis, saying the Redis queue was retired", async () => {
  const api = Bun.spawn([process.execPath, join(import.meta.dir, "index.ts")], {
    cwd: dir,
    env: {
      ...inheritedEnv(),
      CONVEYOR_QUEUE: "redis",
      CONVEYOR_AUTH: "disabled",
      CONVEYOR_HOST: "127.0.0.1",
      PORT: "0",
      DB_PATH: join(dir, "conveyor.db"),
      DATA_DIR: dir,
    },
    stdout: "ignore",
    stderr: "pipe",
  });
  const exited = await Promise.race([api.exited, Bun.sleep(10_000).then(() => "still running")]);
  if (exited === "still running") api.kill("SIGKILL");
  expect(exited).toBe(1);
  expect(await new Response(api.stderr).text()).toContain(REDIS_QUEUE_RETIRED);
});
