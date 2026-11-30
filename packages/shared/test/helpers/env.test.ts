import { describe, expect, test } from "bun:test";
import { inheritedEnv } from "./env.ts";

describe("inheritedEnv", () => {
  test("drops the queue mode an operator exported, so a test's own choice decides it", () => {
    const env = { CONVEYOR_QUEUE: "redis", PATH: "/bin" };
    expect(inheritedEnv(env)).toEqual({ PATH: "/bin" });
    expect(env.CONVEYOR_QUEUE).toBe("redis");
  });
});
