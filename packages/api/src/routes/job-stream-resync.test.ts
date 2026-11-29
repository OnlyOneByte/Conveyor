import { afterEach, describe, expect, test } from "bun:test";
import { randomUUID } from "node:crypto";
import { createConnection, createServer, type Server, type Socket } from "node:net";
import { type JobState, jobChannel, jobSnapshotKey } from "@conveyor/shared";
import websocket from "@fastify/websocket";
import Fastify, { type FastifyInstance } from "fastify";
import { Redis } from "ioredis";
import { FakeSubscriber } from "../../test/helpers/fake-subscriber.ts";
import { createStatusHub, type StatusHub } from "../status-hub.js";
import { type JobStreamDeps, registerJobStream } from "./job-stream.js";

const jobId = randomUUID();
const frame = (state: JobState, seq: number) => JSON.stringify({ seq, jobId, state, at: seq });
let app: FastifyInstance | undefined;
const logs: string[] = [];

afterEach(async () => {
  app?.server.closeAllConnections();
  await app?.close();
  app = undefined;
  logs.length = 0;
});

async function until(what: string, ready: () => boolean, ms = 5000): Promise<void> {
  const deadline = Date.now() + ms;
  while (!ready()) {
    if (Date.now() > deadline) throw new Error(`${what} not reached within ${ms} ms`);
    await Bun.sleep(5);
  }
}

async function stream(hub: StatusHub, deps: Partial<JobStreamDeps>) {
  app = Fastify({
    logger: { level: "warn", stream: { write: (line: string) => logs.push(line) } },
  });
  await app.register(websocket);
  registerJobStream(app, { hub, snapshot: async () => null, queued: async () => true, ...deps });
  const base = (await app.listen({ host: "127.0.0.1", port: 0 })).replace("http", "ws");
  const ws = new WebSocket(`${base}/jobs/${jobId}/ws`);
  const states: string[] = [];
  let code = 0;
  ws.addEventListener("message", (e) => states.push(JSON.parse(String(e.data)).state));
  ws.addEventListener("close", (e) => (code = e.code));
  return { states, closed: () => code };
}

function fakeHub() {
  const subscribers: FakeSubscriber[] = [];
  const hub = createStatusHub(
    () => {
      const sub = new FakeSubscriber();
      subscribers.push(sub);
      return sub;
    },
    () => {},
  );
  const reconnect = () => subscribers[0]?.emitReady();
  const publish = (payload: string) => subscribers[0]?.emit(jobChannel(jobId), payload);
  return { hub, reconnect, publish };
}

describe("a job stream after the status subscriber reconnects", () => {
  test("sends a newer snapshot it missed, and closes when that snapshot is terminal", async () => {
    const { hub, reconnect } = fakeHub();
    let snapshot = frame("printing", 1);
    const socket = await stream(hub, { snapshot: async () => snapshot });
    await until("the first frame", () => socket.states.length === 1);
    snapshot = frame("done", 2);
    reconnect();
    await until("the stream to close", () => socket.closed() !== 0);
    expect([socket.states, socket.closed()]).toEqual([["printing", "done"], 1000]);
  });

  test("sends nothing when the snapshot is no newer than what it already sent", async () => {
    const { hub, reconnect, publish } = fakeHub();
    let reads = 0;
    const snapshot = async () => {
      reads++;
      return frame("printing", 1);
    };
    const socket = await stream(hub, { snapshot });
    await until("the first frame", () => socket.states.length === 1);
    reconnect();
    await until("the resync read", () => reads === 2);
    publish(frame("slicing", 2));
    await until("the next live frame", () => socket.states.length >= 2);
    expect([socket.states, socket.closed()]).toEqual([["printing", "slicing"], 0]);
  });

  test("a failed resync read is logged and closes the stream with 1011, so the page recovers", async () => {
    const { hub, reconnect } = fakeHub();
    let reads = 0;
    const snapshot = async () => {
      reads++;
      if (reads > 1) throw new Error("redis is still loading");
      return frame("printing", 1);
    };
    const socket = await stream(hub, { snapshot });
    await until("the first frame", () => socket.states.length === 1);
    reconnect();
    await until("the stream to close", () => socket.closed() !== 0);
    expect(logs.some((line) => line.includes("job stream resync after a reconnect failed"))).toBe(
      true,
    );
    expect([socket.states, socket.closed()]).toEqual([["printing"], 1011]);
  });

  test("a resync read that takes too long closes the stream with 1011", async () => {
    const { hub, reconnect } = fakeHub();
    let reads = 0;
    const snapshot = async () => {
      reads++;
      return reads > 1 ? new Promise<string>(() => {}) : frame("printing", 1);
    };
    const socket = await stream(hub, { snapshot, limits: { buffered: 8, readMs: 50 } });
    await until("the first frame", () => socket.states.length === 1);
    reconnect();
    await until("the stream to close", () => socket.closed() !== 0);
    expect([socket.states, socket.closed()]).toEqual([["printing"], 1011]);
  });
});

describe("live frames on a job stream", () => {
  test("a frame no newer than the last one sent is dropped, so the page never steps back", async () => {
    const { hub, reconnect, publish } = fakeHub();
    let snapshot = frame("generating", 1);
    const socket = await stream(hub, { snapshot: async () => snapshot });
    await until("the first frame", () => socket.states.length === 1);
    snapshot = frame("slicing", 3);
    reconnect();
    await until("the resynced snapshot", () => socket.states.length === 2);
    publish(frame("slicing", 3));
    publish(frame("generating", 2));
    publish(frame("printing", 4));
    await until("the newer live frame", () => socket.states.length === 3);
    publish(frame("done", 5));
    await until("the stream to close", () => socket.closed() !== 0);
    expect(socket.states).toEqual(["generating", "slicing", "printing", "done"]);
  });

  test("a frame from an older worker without a seq is still forwarded", async () => {
    const { hub, publish } = fakeHub();
    const socket = await stream(hub, { snapshot: async () => frame("generating", 7) });
    await until("the first frame", () => socket.states.length === 1);
    publish(JSON.stringify({ jobId, state: "slicing", at: 9 }));
    publish(JSON.stringify({ jobId, state: "done", at: 10 }));
    await until("the stream to close", () => socket.closed() !== 0);
    expect([socket.states, socket.closed()]).toEqual([["generating", "slicing", "done"], 1000]);
  });
});

const url = process.env.REDIS_URL;

function cuttableProxy(target: URL): { server: Server; port: () => number; cut(ms: number): void } {
  const sockets = new Set<Socket>();
  let refusing = false;
  const track = (socket: Socket) => {
    sockets.add(socket);
    socket.on("close", () => sockets.delete(socket));
    socket.on("error", () => socket.destroy());
  };
  const server = createServer((client) => {
    track(client);
    if (refusing) return client.destroy();
    const upstream = createConnection(Number(target.port), target.hostname);
    track(upstream);
    client.pipe(upstream);
    upstream.pipe(client);
  });
  return {
    server,
    port: () => {
      const address = server.address();
      return typeof address === "object" && address ? address.port : 0;
    },
    cut(ms) {
      refusing = true;
      for (const socket of sockets) socket.destroy();
      setTimeout(() => (refusing = false), ms);
    },
  };
}

test.skipIf(!url)(
  "on real Redis, a job that ends while the subscriber is cut off still ends its stream",
  async () => {
    const target = new URL(url ?? "");
    const proxy = cuttableProxy(target);
    await new Promise<void>((resolve) => proxy.server.listen(0, "127.0.0.1", resolve));
    const direct = new Redis(target.toString());
    const viaProxy = new URL(target);
    viaProxy.hostname = "127.0.0.1";
    viaProxy.port = String(proxy.port());
    const subscriber = new Redis(viaProxy.toString(), { enableReadyCheck: false });
    try {
      await direct.set(jobSnapshotKey(jobId), frame("printing", 1));
      const hub = createStatusHub(
        () => subscriber,
        () => {},
      );
      const socket = await stream(hub, { snapshot: (id) => direct.get(jobSnapshotKey(id)) });
      await until("the first frame", () => socket.states.length === 1);
      proxy.cut(1000);
      await until("the subscriber to notice", () => subscriber.status !== "ready");
      await direct.set(jobSnapshotKey(jobId), frame("done", 2));
      await direct.publish(jobChannel(jobId), frame("done", 2));
      await until("the stream to close", () => socket.closed() !== 0, 10_000);
      expect([socket.states, socket.closed()]).toEqual([["printing", "done"], 1000]);
    } finally {
      await direct.del(jobSnapshotKey(jobId));
      direct.disconnect();
      subscriber.disconnect();
      proxy.server.close();
    }
  },
  20_000,
);
