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

type Session = (ws: ServerWebSocket<unknown>) => void;
let server: ReturnType<typeof Bun.serve> | undefined;

afterEach(() => {
  server?.stop(true);
  server = undefined;
});

function printer(sessions: Session[], rest: Session) {
  const seen = { connections: 0 };
  server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch: (req, srv) =>
      srv.upgrade(req, { data: undefined }) ? undefined : new Response("no", { status: 400 }),
    websocket: {
      open: (ws) => (sessions[seen.connections++] ?? rest)(ws),
      message: () => {},
    },
  });
  return { seen, address: `127.0.0.1:${server.port}` };
}

const hangUp: Session = (ws) => ws.close(1001, "wifi blip");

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

const watch = (address: string, idleTimeoutMs: number, signal?: AbortSignal) =>
  streamStatus({ address, mainboardId: "mb", idleTimeoutMs, reconnectMs: 20 }, signal);

test("a socket that drops mid-print is reconnected and the print is followed to its end", async () => {
  const { seen, address } = printer(
    [
      (ws) => {
        ws.send(frame(13, 40));
        setTimeout(() => ws.close(1001, "wifi blip"), 20);
      },
      (ws) => ws.send(frame(9, 100)),
    ],
    hangUp,
  );
  expect(await drain(watch(address, 2_000))).toEqual({
    states: ["printing", "done"],
    error: undefined,
  });
  expect(seen.connections).toBe(2);
});

test("a printer that keeps dropping is retried, spaced out, until the idle bound fails the watch", async () => {
  const { seen, address } = printer([], hangUp);
  const result = await drain(watch(address, 300));
  expect(result).toEqual({
    states: [],
    error: `[transport] elegoo status from ${address}: no print status for 300 ms`,
  });
  expect(seen.connections).toBeGreaterThan(1);
  expect(seen.connections).toBeLessThanOrEqual(300 / 20 + 1);
});

test("a cancel ends the stream without reconnecting", async () => {
  const cancel = new AbortController();
  const { seen, address } = printer([(ws) => ws.send(frame(13, 40))], hangUp);
  const states: string[] = [];
  for await (const s of watch(address, 2_000, cancel.signal)) {
    states.push(s.state);
    cancel.abort();
  }
  await Bun.sleep(100);
  expect([states, seen.connections]).toEqual([["printing"], 1]);
});
