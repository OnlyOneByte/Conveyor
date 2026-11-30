import { describe, expect, test } from "bun:test";
import { jobSent, onJobSent } from "./belt";

describe("a sent job nudges the belt", () => {
  test("calls each listener once per send until it stops listening", () => {
    let heard = 0;
    const stop = onJobSent(() => {
      heard += 1;
    });
    jobSent();
    expect(heard).toBe(1);
    stop();
    jobSent();
    expect(heard).toBe(1);
  });
});
