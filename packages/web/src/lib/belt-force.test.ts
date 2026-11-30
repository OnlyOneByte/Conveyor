import { describe, expect, test } from "bun:test";
import { createTicker } from "./belt";

function rig(ready = () => true) {
  const polls: (() => void)[] = [];
  const poll = () => new Promise<void>((done) => polls.push(done));
  const tick = createTicker({ poll, covered: () => false }, ready);
  const order: string[] = [];
  const forced = (name: string) => void tick.force().then(() => order.push(name));
  const settle = async (at: number) => {
    polls[at]?.();
    for (let i = 0; i < 5; i++) await Promise.resolve();
  };
  return { tick, polls, order, forced, settle };
}

describe("a forced belt poll", () => {
  test("resolves only once the poll it started has answered", async () => {
    const { polls, order, forced, settle } = rig();
    forced("sent");
    await settle(-1);
    expect(order).toEqual([]);
    await settle(0);
    expect(polls).toHaveLength(1);
    expect(order).toEqual(["sent"]);
  });

  test("forced mid-poll waits for the next poll, not the one already asking", async () => {
    const { tick, polls, order, forced, settle } = rig();
    tick();
    forced("sent");
    await settle(0);
    expect(polls).toHaveLength(2);
    expect(order).toEqual([]);
    await settle(1);
    expect(order).toEqual(["sent"]);
  });

  test("resolves at once when the belt isn't polling at all", async () => {
    const { polls, order, forced, settle } = rig(() => false);
    forced("hidden");
    await settle(-1);
    expect(polls).toHaveLength(0);
    expect(order).toEqual(["hidden"]);
  });
});
