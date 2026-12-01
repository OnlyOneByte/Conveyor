import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { queueMode, REDIS_QUEUE_RETIRED } from "./queue-mode.ts";

describe("queueMode", () => {
  test("defaults to sqlite", () => {
    expect(queueMode({})).toBe("sqlite");
    expect(queueMode({ CONVEYOR_QUEUE: "" })).toBe("sqlite");
  });

  test("refuses redis, saying the Redis queue was retired and how its jobs move", () => {
    expect(queueMode({ CONVEYOR_QUEUE: "sqlite" })).toBe("sqlite");
    expect(() => queueMode({ CONVEYOR_QUEUE: "redis" })).toThrow(REDIS_QUEUE_RETIRED);
    expect(REDIS_QUEUE_RETIRED).toStartWith("CONVEYOR_QUEUE=redis is no longer supported");
  });

  test("refuses an unknown mode", () => {
    expect(() => queueMode({ CONVEYOR_QUEUE: "postgres" })).toThrow("got postgres");
  });
});

describe("the compose file", () => {
  const compose = readFileSync(join(import.meta.dir, "../../../docker-compose.yml"), "utf8");
  const service = (name: string) =>
    compose.split(/\n {2}(?=\w[\w-]*:\n)/).find((s) => s.startsWith(`${name}:`));

  test.each(["api", "worker"])(
    "passes the one CONVEYOR_QUEUE value, sqlite by default, to %s",
    (name) => {
      expect(service(name)).toContain(`- CONVEYOR_QUEUE=\${CONVEYOR_QUEUE:-sqlite}`);
      expect(service(name)).not.toContain("CONVEYOR_QUEUE_UNSTABLE");
    },
  );

  test("gives Redis only to the worker, which reads it once to move an old queue, and never needs it", () => {
    expect(service("worker")).toContain("redis: { condition: service_healthy, required: false }");
    expect(service("worker")).toContain("- REDIS_URL=redis://redis:6379");
    expect(service("api")).not.toContain("redis");
  });

  test("starts redis only with the redis profile", () => {
    expect(service("redis")).toContain('profiles: ["redis"]');
  });
});
