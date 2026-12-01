import { describe, expect, test } from "bun:test";
import { parseStatusEvent } from "@conveyor/shared";

describe("parseStatusEvent", () => {
  test("accepts a well-formed event", () => {
    const evt = parseStatusEvent(JSON.stringify({ jobId: "j", state: "done", at: 1 }));
    expect(evt?.state).toBe("done");
  });

  test.each([
    ["not json", "{"],
    ["an unknown state", JSON.stringify({ jobId: "j", state: "exploded", at: 1 })],
    ["a missing jobId", JSON.stringify({ state: "done", at: 1 })],
    ["null", null],
  ])("rejects %s", (_label, raw) => {
    expect(parseStatusEvent(raw)).toBeUndefined();
  });
});
