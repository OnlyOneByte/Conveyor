import { describe, expect, test } from "bun:test";
import { inheritedEnv } from "./env.ts";

describe("inheritedEnv", () => {
  test("drops the queue mode an operator exported, so a test's own choice decides it", () => {
    const env = { CONVEYOR_QUEUE: "sqlite", CONVEYOR_QUEUE_UNSTABLE: "1", PATH: "/bin" };
    expect(inheritedEnv(env)).toEqual({ PATH: "/bin" });
    expect(env.CONVEYOR_QUEUE).toBe("sqlite");
  });
});
