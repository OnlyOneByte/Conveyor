import { afterEach, expect, test } from "bun:test";
import { streamStatus } from "./stream";

const RealWebSocket = globalThis.WebSocket;
afterEach(() => Reflect.set(globalThis, "WebSocket", RealWebSocket));

class SilentSocket {
  onopen: (() => void) | null = null;
  onmessage: ((ev: { data: string }) => void) | null = null;
  onerror: (() => void) | null = null;
  onclose: (() => void) | null = null;
  constructor(readonly url: string) {
    queueMicrotask(() => this.onopen?.());
  }
  send() {}
  close() {}
}

test("a status error names the printer without the password in its address", async () => {
  Reflect.set(globalThis, "WebSocket", SilentSocket);
  const stream = streamStatus({
    address: "admin:S3cret@10.0.0.8",
    mainboardId: "mb",
    idleTimeoutMs: 20,
    filename: "a.gcode",
  });
  const outcome = await (async () => {
    try {
      for await (const _ of stream) return "a status";
      return "ended";
    } catch (err) {
      return err instanceof Error ? err.message : String(err);
    }
  })();
  expect(outcome).toContain("***@10.0.0.8");
  expect(outcome).not.toContain("S3cret");
});
