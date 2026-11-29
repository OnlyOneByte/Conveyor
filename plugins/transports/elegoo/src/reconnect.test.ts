import { afterEach, expect, test } from "bun:test";
import type { PrintStatus } from "@conveyor/shared";
import type { ServerWebSocket } from "bun";
import { streamStatus } from "./stream";

const frame = (printStatus: number, progress: number) =>
  JSON.stringify({
    Topic: "sdcp/status/mb",
    Data: {
      Status: { CurrentStatus: [1], PrintInfo: { Status: printStatus, Progress: progress } },
    },
  });
const PRINTING = frame(13, 40);
const PAUSED = frame(6, 40);
const DONE = frame(9, 100);

type Socket = ServerWebSocket<unknown>;

interface Printer {
  address: string;
  connections: number;
  dropped: Promise<void>;
  set(state: string): void;
}

interface Behaviour {
  state?: string;
  dropAfterMs?: (connection: number) => number | undefined;
  onAnswer?: (printer: Printer, connection: number) => void;
}

let server: ReturnType<typeof Bun.serve> | undefined;

afterEach(() => {
  server?.stop(true);
  server = undefined;
});

function printer({ state, dropAfterMs = () => undefined, onAnswer }: Behaviour): Printer {
  let current = state;
  let open: Socket | undefined;
  let markDropped = () => {};
  const fake: Printer = {
    address: "",
    connections: 0,
    dropped: new Promise<void>((resolve) => {
      markDropped = resolve;
    }),
    set(next) {
      current = next;
      open?.send(next);
    },
  };
  const byConnection = new Map<Socket, number>();
  server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch: (req, srv) =>
      srv.upgrade(req, { data: undefined }) ? undefined : new Response("no", { status: 400 }),
    websocket: {
      open(ws) {
        const connection = fake.connections++;
        byConnection.set(ws, connection);
        open = ws;
        const after = dropAfterMs(connection);
        if (after !== undefined) setTimeout(() => ws.close(1001, "wifi blip"), after);
      },
      message(ws, raw) {
        if (JSON.parse(String(raw)).Data?.Cmd !== 0 || current === undefined) return;
        ws.send(current);
        onAnswer?.(fake, byConnection.get(ws) ?? -1);
      },
      close(ws) {
        if (open === ws) open = undefined;
        markDropped();
      },
    },
  });
  fake.address = `127.0.0.1:${server.port}`;
  return fake;
}

async function drain(stream: AsyncIterable<PrintStatus>) {
  const states: string[] = [];
  const error = await (async () => {
    for await (const s of stream) {
      states.push(s.state);
      if (s.state === "done") return;
    }
  })().then(
    () => undefined,
    (e: unknown) => (e instanceof Error ? e.message : String(e)),
  );
  return { states, error };
}

const watch = (address: string, idleTimeoutMs: number, reconnectMs: number, signal?: AbortSignal) =>
  streamStatus({ address, mainboardId: "mb", idleTimeoutMs, reconnectMs }, signal);

test("a print that finished while the socket was down is read as soon as it reconnects", async () => {
  const fake = printer({ state: PRINTING, dropAfterMs: (n) => (n === 0 ? 800 : undefined) });
  void fake.dropped.then(() => fake.set(DONE));
  expect(await drain(watch(fake.address, 2_000, 600))).toEqual({
    states: ["printing", "done"],
    error: undefined,
  });
  expect(fake.connections).toBe(2);
});

test("a paused print whose socket drops just before a refresh stays alive", async () => {
  const fake = printer({
    state: PAUSED,
    dropAfterMs: (n) => (n === 0 ? 1_800 : undefined),
    onAnswer: (self, connection) => {
      if (connection === 1) self.set(DONE);
    },
  });
  const { states, error } = await drain(watch(fake.address, 2_000, 600));
  expect([error, states.at(-1), fake.connections]).toEqual([undefined, "done", 2]);
});

test("a printer that keeps dropping is retried, spaced out, until the idle bound fails the watch", async () => {
  const fake = printer({ dropAfterMs: () => 0 });
  expect(await drain(watch(fake.address, 300, 20))).toEqual({
    states: [],
    error: `[transport] elegoo status from ${fake.address}: no print status for 300 ms`,
  });
  expect(fake.connections).toBeGreaterThan(1);
  expect(fake.connections).toBeLessThanOrEqual(300 / 20 + 1);
});

test("a cancel while connected ends the stream without reconnecting", async () => {
  const cancel = new AbortController();
  const fake = printer({ state: PRINTING });
  const states: string[] = [];
  for await (const s of watch(fake.address, 2_000, 20, cancel.signal)) {
    states.push(s.state);
    cancel.abort();
  }
  await Bun.sleep(100);
  expect([states, fake.connections]).toEqual([["printing"], 1]);
});

test("a cancel during the reconnect wait opens no new socket", async () => {
  const cancel = new AbortController();
  const fake = printer({ state: PRINTING, dropAfterMs: () => 50 });
  const run = drain(watch(fake.address, 5_000, 800, cancel.signal));
  await fake.dropped;
  await Bun.sleep(200);
  cancel.abort();
  expect(await run).toEqual({ states: ["printing"], error: undefined });
  await Bun.sleep(1_000);
  expect(fake.connections).toBe(1);
});

test("a stream its reader stops at the print's end closes for good, with no reconnect", async () => {
  const fake = printer({ state: PRINTING, onAnswer: (self) => self.set(DONE) });
  let closes = 0;
  const closed = new Promise<void>((resolve) => {
    void fake.dropped.then(() => {
      closes++;
      resolve();
    });
  });
  expect(await drain(watch(fake.address, 5_000, 50))).toEqual({
    states: ["printing", "done"],
    error: undefined,
  });
  await closed;
  await Bun.sleep(500);
  expect([closes, fake.connections]).toEqual([1, 1]);
});
