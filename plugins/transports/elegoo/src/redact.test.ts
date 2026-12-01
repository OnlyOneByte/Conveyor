import { afterEach, expect, test } from "bun:test";
import { elegooStatusOnce } from "./ready";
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

class GarbageSocket extends SilentSocket {
  constructor(url: string) {
    super(url);
    for (let i = 0; i < 3; i++)
      queueMicrotask(() => this.onmessage?.({ data: "<html>busy</html>" }));
  }
}

test("an unreadable-frames error names the printer without the password", async () => {
  Reflect.set(globalThis, "WebSocket", GarbageSocket);
  const stream = streamStatus({
    address: "admin:S3cret@10.0.0.8",
    mainboardId: "mb",
    idleTimeoutMs: 60_000,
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
  expect(outcome).toContain("unreadable frames");
  expect(outcome).toContain("***@10.0.0.8");
  expect(outcome).not.toContain("S3cret");
});

test("an idle-check error names the printer without the password in its address", async () => {
  const outcome = await elegooStatusOnce("u:S3cretPw@127.0.0.1:1", "mb", 500).then(
    () => "answered",
    (err: Error) => err.message,
  );
  expect(outcome).toContain("***@127.0.0.1:1");
  expect(outcome).not.toContain("S3cretPw");
});

test("the stub log hides the password in the address", async () => {
  const previous = process.env.CONVEYOR_ENGINE_STUB;
  process.env.CONVEYOR_ENGINE_STUB = "1";
  try {
    const { elegoo: plugin } = await import(`./index.ts?stub-${Date.now()}`);
    const lines: string[] = [];
    const ctx = {
      jobId: "j1",
      log: (line: string) => lines.push(line),
      signal: new AbortController().signal,
    };
    const target = { id: "p", transportId: "elegoo", address: "u:S3cretPw@10.0.0.8", secrets: {} };
    await plugin.submit({ path: "/tmp/a.gcode" }, target, ctx);
    expect(lines.join("\n")).toContain("***@10.0.0.8");
    expect(lines.join("\n")).not.toContain("S3cretPw");
  } finally {
    if (previous === undefined) delete process.env.CONVEYOR_ENGINE_STUB;
    else process.env.CONVEYOR_ENGINE_STUB = previous;
  }
});
