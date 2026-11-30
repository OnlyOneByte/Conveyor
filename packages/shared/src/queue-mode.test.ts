import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { queueMode } from "./queue-mode.ts";

describe("queueMode", () => {
  test("defaults to sqlite", () => {
    expect(queueMode({})).toBe("sqlite");
    expect(queueMode({ CONVEYOR_QUEUE: "" })).toBe("sqlite");
  });

  test("runs redis only when asked, and needs no other flag for either", () => {
    expect(queueMode({ CONVEYOR_QUEUE: "redis" })).toBe("redis");
    expect(queueMode({ CONVEYOR_QUEUE: "sqlite" })).toBe("sqlite");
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

  test.each(["api", "worker"])(
    "lets %s start without the redis service, which the sqlite queue never uses",
    (name) => {
      expect(service(name)).toContain("redis: { condition: service_healthy, required: false }");
    },
  );

  test("starts redis only with the redis profile", () => {
    expect(service("redis")).toContain('profiles: ["redis"]');
  });
});
