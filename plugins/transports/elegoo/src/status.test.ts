import { afterEach, describe, expect, test } from "bun:test";
import type { PrintHandle, PrintStatus } from "@conveyor/shared";
import { elegoo } from "./index";
import { MAX_BAD_STATUS_FRAMES } from "./stream";

const RealWebSocket = globalThis.WebSocket;
const BAD = "<html>busy</html>";
const NOTICE = JSON.stringify({ Topic: "sdcp/notice/mb", Data: { Data: { Message: "hi" } } });

afterEach(() => {
  Reflect.set(globalThis, "WebSocket", RealWebSocket);
});

class PushSocket {
  static pushes: string[] = [];
  static closed = 0;
  onmessage: ((ev: { data: string }) => void) | null = null;
  onerror: (() => void) | null = null;
  onclose: (() => void) | null = null;
  constructor(readonly url: string) {
    for (const data of PushSocket.pushes) queueMicrotask(() => this.onmessage?.({ data }));
  }
  close() {
    PushSocket.closed++;
  }
}

function usePushes(pushes: string[]) {
  PushSocket.pushes = pushes;
  PushSocket.closed = 0;
  Reflect.set(globalThis, "WebSocket", PushSocket);
}

const handle: PrintHandle = {
  transportId: "elegoo",
  printerId: "conveyor-printer-1",
  ref: "a.gcode",
  address: "10.0.0.8",
  deviceId: "mainboard-abc",
};

async function drainStatus(watched: PrintHandle = handle): Promise<PrintStatus[]> {
  const seen: PrintStatus[] = [];
  const drain = (async () => {
    for await (const s of elegoo.status(watched)) seen.push(s);
  })();
  await Promise.race([
    drain,
    new Promise<never>((_, reject) =>
      setTimeout(() => reject(new Error("elegoo status did not finish in 1000 ms")), 1000),
    ),
  ]);
  return seen;
}

function statusFrame(printStatus: number, progress: number): string {
  return JSON.stringify({
    Topic: "sdcp/status/mb",
    Data: {
      Status: { CurrentStatus: [1], PrintInfo: { Status: printStatus, Progress: progress } },
    },
  });
}

function errorFrame(code: number | string): string {
  return JSON.stringify({ Topic: "sdcp/error/mb", Data: { Data: { ErrorCode: code } } });
}

describe("elegoo status stream", () => {
  test("three unreadable status frames end the stream with a transport error", async () => {
    usePushes(Array(MAX_BAD_STATUS_FRAMES).fill(BAD));
    await expect(drainStatus()).rejects.toThrow(
      "elegoo status from 10.0.0.8: 3 unreadable frames since the last status, last: JSON Parse error",
    );
    expect(PushSocket.closed).toBe(1);
  });

  test("notice frames between unreadable frames do not reset the count", async () => {
    usePushes([BAD, NOTICE, BAD, NOTICE, BAD, NOTICE]);
    await expect(drainStatus()).rejects.toThrow("3 unreadable frames since the last status");
  });

  test("a readable status frame resets the unreadable-frame count", async () => {
    const bad = Array(MAX_BAD_STATUS_FRAMES - 1).fill(BAD);
    usePushes([...bad, statusFrame(13, 40), ...bad, statusFrame(9, 100)]);
    const seen = await drainStatus();
    expect(seen.map((s) => s.state)).toEqual(["transferring", "printing", "done"]);
  });

  test("an sdcp/error before printing is observed fails the print with its code", async () => {
    usePushes([errorFrame(1)]);
    const seen = await drainStatus();
    expect(seen.map((s) => s.state)).toEqual(["transferring", "failed"]);
    expect(seen[1]?.message).toBe("printer reported SDCP error 1");
  });

  test("a string error code fails the print the same way", async () => {
    usePushes([errorFrame("2")]);
    const seen = await drainStatus();
    expect(seen[1]).toEqual({ state: "failed", message: "printer reported SDCP error 2" });
  });

  test("an sdcp/error while printing is kept as a note and the print continues", async () => {
    usePushes([statusFrame(13, 10), errorFrame(1), statusFrame(9, 100)]);
    const seen = await drainStatus();
    expect(seen).toEqual([
      { state: "transferring" },
      { state: "printing", progress: 0.1 },
      { state: "printing", progress: 0.1, message: "printer reported SDCP error 1 while printing" },
      { state: "done", progress: 1 },
    ]);
  });

  test("reports the layer, layer count and time left from the ticks, which FDM firmware sends in seconds", async () => {
    const layered = (info: Record<string, unknown>) =>
      JSON.stringify({
        Topic: "sdcp/status/mb",
        Data: { Status: { CurrentStatus: [1], PrintInfo: { Status: 13, Progress: 5, ...info } } },
      });
    usePushes([
      layered({ CurrentTicks: 4160.40348639997, TotalTicks: 9193 }),
      layered({ CurrentLayer: 100, TotalLayer: 1000, CurrentTicks: 3600, TotalTicks: 36000 }),
      layered({ CurrentLayer: 0, TotalLayer: 0, CurrentTicks: 0, TotalTicks: 0 }),
      layered({ CurrentLayer: 2.5, CurrentTicks: 5_000, TotalTicks: 4_000 }),
      layered({ CurrentTicks: -5, TotalTicks: 100 }),
      statusFrame(9, 100),
    ]);
    const seen = await drainStatus();
    expect(seen.slice(1, -1)).toStrictEqual([
      { state: "printing", progress: 0.05, print: { secondsLeft: 5033 } },
      {
        state: "printing",
        progress: 0.05,
        print: { layer: 100, layers: 1000, secondsLeft: 32_400 },
      },
      { state: "printing", progress: 0.05, print: { layer: 0 } },
      { state: "printing", progress: 0.05, print: undefined },
      { state: "printing", progress: 0.05, print: undefined },
    ]);
  });

  test("a spec-shaped frame with Status at the top level completes the print", async () => {
    const done = JSON.stringify({
      Topic: "sdcp/status/mb",
      MainboardID: "mb",
      TimeStamp: 1,
      Status: { CurrentStatus: [0], PrintInfo: { Status: 9, Filename: "a.gcode" } },
    });
    usePushes([done]);
    const seen = await drainStatus();
    expect(seen.map((s) => s.state)).toEqual(["transferring", "done"]);
  });

  const idleAfter = (printStatus: number, Filename?: string, TaskId?: string) =>
    JSON.stringify({
      Topic: "sdcp/status/mb",
      Data: {
        Status: { CurrentStatus: [0], PrintInfo: { Status: printStatus, Filename, TaskId } },
      },
    });

  test("the last print's finished or stopped frame, pushed first, doesn't end this job", async () => {
    for (const stale of [idleAfter(9, "conveyor-old.gcode"), idleAfter(8), idleAfter(9)]) {
      usePushes([stale, statusFrame(13, 0.2), statusFrame(9, 1)]);
      const seen = await drainStatus();
      expect(seen.map((s) => s.state)).toEqual(["transferring", "printing", "done"]);
    }
  });

  test("a finished frame naming this job's file ends it, even if no printing frame was seen", async () => {
    usePushes([idleAfter(9, "a.gcode")]);
    expect((await drainStatus()).map((s) => s.state)).toEqual(["transferring", "done"]);
    usePushes([idleAfter(8, "a.gcode")]);
    expect((await drainStatus()).map((s) => s.state)).toEqual(["transferring", "canceled"]);
    usePushes([idleAfter(9, "/local/a.gcode")]);
    expect((await drainStatus()).map((s) => s.state)).toEqual(["transferring", "done"]);
  });

  test("a finished frame whose TaskId differs from the one before the start is this job's", async () => {
    const started = { ...handle, priorTask: "task-before" };
    usePushes([idleAfter(9, undefined, "task-before"), idleAfter(9, undefined, "task-ours")]);
    expect((await drainStatus(started)).map((s) => s.state)).toEqual(["transferring", "done"]);
    usePushes([idleAfter(8, undefined, "task-ours")]);
    const fromIdle = { ...handle, priorTask: "" };
    expect((await drainStatus(fromIdle)).map((s) => s.state)).toEqual(["transferring", "canceled"]);
  });

  const printingOf = (Filename: string, Progress: number) =>
    JSON.stringify({
      Topic: "sdcp/status/mb",
      Data: { Status: { CurrentStatus: [1], PrintInfo: { Status: 13, Progress, Filename } } },
    });

  test("another file's print and ending are never this job's, even after it was seen printing", async () => {
    usePushes([
      statusFrame(13, 20),
      printingOf("/local/other.gcode", 70),
      idleAfter(9, "/local/other.gcode"),
      idleAfter(8, "a.gcode"),
    ]);
    const seen = await drainStatus();
    expect(seen.map((s) => s.state)).toEqual(["transferring", "printing", "canceled"]);
    expect(seen[1]).toMatchObject({ progress: 0.2 });
  });

  test("a new TaskId on another file doesn't end the job", async () => {
    const started = { ...handle, priorTask: "task-before" };
    usePushes([idleAfter(9, "other.gcode", "task-other"), idleAfter(8, "a.gcode", "task-ours")]);
    const seen = await drainStatus(started);
    expect(seen.map((s) => s.state)).toEqual(["transferring", "canceled"]);
  });

  test("without a TaskId before the start, a TaskId alone doesn't end the job", async () => {
    usePushes([idleAfter(9, undefined, "task-any"), statusFrame(13, 0.5), statusFrame(9, 1)]);
    const seen = await drainStatus();
    expect(seen.map((s) => s.state)).toEqual(["transferring", "printing", "done"]);
  });
});
