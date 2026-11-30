import { expect, test } from "bun:test";
import { EventEmitter } from "node:events";
import { Redis } from "ioredis";
import { dropsItsRedisKeys } from "../../../shared/test/helpers/index.ts";
import { closeQueue, settledQueueEnd } from "./close-queue.ts";

const URL = "redis://127.0.0.1:6379";

class FakeConnection extends EventEmitter {
  disconnects = 0;
  connects = 0;
  stream?: { writable: boolean };
  constructor(
    public status: string,
    private readonly answer: () => Promise<unknown>,
  ) {
    super();
  }
  connect() {
    this.connects++;
    return this.answer();
  }
  disconnect() {
    this.disconnects++;
    if (this.stream?.writable === false && this.status !== "end")
      setTimeout(() => {
        this.status = "end";
        this.emit("end");
      }, 5);
  }
}

const parts = (connection: FakeConnection, bullReady: () => Promise<unknown> = async () => {}) => {
  const obliterated: boolean[] = [];
  const redis = { disconnects: 0, disconnect: () => void redis.disconnects++ };
  return {
    obliterated,
    redis,
    parts: {
      connection,
      redis,
      jobQueue: {
        obliterate: async (opts: { force: boolean }) => void obliterated.push(opts.force),
        waitUntilReady: bullReady,
      },
    },
  };
};

test("a Redis that refuses the reconnect rejects, and both clients still disconnect", async () => {
  const down = new FakeConnection("end", () => Promise.reject(new Error("connect ECONNREFUSED")));
  const queue = parts(down);
  await expect(closeQueue(URL, queue.parts, 50)).rejects.toThrow("connect ECONNREFUSED");
  expect([down.disconnects, queue.redis.disconnects, queue.obliterated]).toEqual([1, 1, []]);
});

test("a connection that never turns ready rejects within the bound, and both clients still disconnect", async () => {
  const stuck = new FakeConnection("connecting", () => new Promise(() => {}));
  const queue = parts(stuck);
  const started = Date.now();
  await expect(closeQueue(URL, queue.parts, 50)).rejects.toThrow("queue not back within 50 ms");
  expect(Date.now() - started).toBeLessThan(2_000);
  expect([stuck.disconnects, queue.redis.disconnects, queue.obliterated]).toEqual([1, 1, []]);
});

test("a ready connection obliterates the queue with force, then disconnects", async () => {
  const ready = new FakeConnection("ready", () => Promise.resolve());
  const queue = parts(ready);
  await closeQueue(URL, queue.parts, 50);
  expect([ready.disconnects, queue.redis.disconnects, queue.obliterated]).toEqual([1, 1, [true]]);
});

test("a connection still ready on a closed stream is let end, then reconnected, before it obliterates", async () => {
  const closed = new FakeConnection("ready", async () => {
    closed.status = "ready";
    closed.stream = { writable: true };
  });
  closed.stream = { writable: false };
  const queue = parts(closed);
  await closeQueue(URL, queue.parts, 500);
  expect([closed.connects, closed.disconnects, queue.obliterated]).toEqual([1, 2, [true]]);
});

test("a closed stream that never ends rejects within the bound, and both clients still disconnect", async () => {
  const stuck = new FakeConnection("ready", () => Promise.reject(new Error("must not connect")));
  stuck.stream = { writable: false };
  stuck.disconnect = () => void stuck.disconnects++;
  const queue = parts(stuck);
  await expect(closeQueue(URL, queue.parts, 50)).rejects.toThrow(
    "queue connection didn't end within 50 ms",
  );
  expect([stuck.connects, stuck.disconnects, queue.redis.disconnects, queue.obliterated]).toEqual([
    0,
    2,
    1,
    [],
  ]);
});

test("taking the queue down waits for BullMQ to finish connecting before it disconnects", async () => {
  let connected = () => {};
  const ready = new FakeConnection("ready", () => Promise.resolve());
  ready.stream = { writable: false };
  const queue = parts(ready, () => new Promise<void>((resolve) => (connected = resolve)));
  const down = settledQueueEnd(URL, queue.parts, 500);
  await Bun.sleep(0);
  expect([ready.disconnects, queue.redis.disconnects]).toEqual([0, 0]);
  connected();
  await down;
  expect([ready.status, ready.disconnects, queue.redis.disconnects]).toEqual(["end", 1, 1]);
});

test("taking the queue down fails by name when BullMQ never finishes connecting", async () => {
  const stuck = new FakeConnection("connecting", () => Promise.resolve());
  const queue = parts(stuck, () => new Promise(() => {}));
  await expect(settledQueueEnd(URL, queue.parts, 50)).rejects.toThrow(
    "BullMQ didn't finish connecting within 50 ms",
  );
  expect(stuck.disconnects).toBe(0);
});

test("taking the queue down counts a connection that stays reconnecting after disconnect as ended", async () => {
  const retrying = new FakeConnection("reconnecting", () => Promise.resolve());
  const queue = parts(retrying);
  await settledQueueEnd(undefined, queue.parts, 50);
  expect([retrying.disconnects, queue.redis.disconnects]).toEqual([1, 1]);
});

test("a real ioredis connection stuck retrying a Redis that isn't there is taken down at once", async () => {
  const connection = new Redis("redis://127.0.0.1:1", { retryStrategy: () => 50 });
  connection.on("error", () => {});
  try {
    for (let i = 0; i < 200 && connection.status !== "reconnecting"; i++) await Bun.sleep(5);
    expect(connection.status).toBe("reconnecting");
    const queue = parts(new FakeConnection("end", () => Promise.resolve()));
    await settledQueueEnd(undefined, { ...queue.parts, connection }, 500);
    expect(connection.status).toBe("reconnecting");
  } finally {
    connection.disconnect();
  }
});

test("with no REDIS_URL, taking the queue down doesn't wait for BullMQ", async () => {
  const ended = new FakeConnection("end", () => Promise.resolve());
  const queue = parts(ended, () => new Promise(() => {}));
  await settledQueueEnd(undefined, queue.parts, 50);
  expect([ended.disconnects, queue.redis.disconnects]).toEqual([1, 1]);
});

test.skipIf(!process.env.REDIS_URL)(
  "two teardowns back to back on the real queue both obliterate, as when queue-errors.test.ts follows jobs-queue-deadline.test.ts",
  async () => {
    await settledQueueEnd(process.env.REDIS_URL);
    await closeQueue(process.env.REDIS_URL);
    await closeQueue(process.env.REDIS_URL);
  },
  15_000,
);

test("with no REDIS_URL it only disconnects", async () => {
  const ready = new FakeConnection("end", () => Promise.reject(new Error("must not connect")));
  const queue = parts(ready);
  await closeQueue(undefined, queue.parts, 50);
  expect([ready.disconnects, queue.redis.disconnects, queue.obliterated]).toEqual([1, 1, []]);
});

dropsItsRedisKeys();
