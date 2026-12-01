import { randomUUID } from "node:crypto";
import { type PrintStatus, StageError } from "@conveyor/shared";
import { redactAddress } from "@conveyor/shared/address";
import { toPrintStatus } from "./print-status.js";
import {
  buildCommand,
  exhaustive,
  parsePushFrame,
  SDCP_CMD,
  type SdcpPush,
  type SdcpRead,
} from "./sdcp.js";
import { socketUrl } from "./socket.js";

export const MAX_BAD_STATUS_FRAMES = 3;
export const RECONNECT_MS = 2000;

interface StatusStream {
  address: string;
  mainboardId: string;
  idleTimeoutMs: number;
  filename?: string;
  priorTask?: string;
  reconnectMs?: number;
}

function badCountAfter(read: SdcpRead<SdcpPush>, count: number): number {
  if (read.kind === "malformed") return count + 1;
  if (read.kind === "frame" && read.frame.kind === "status") return 0;
  return count;
}

export async function* streamStatus(
  {
    address,
    mainboardId,
    idleTimeoutMs,
    filename,
    priorTask,
    reconnectMs = RECONNECT_MS,
  }: StatusStream,
  signal?: AbortSignal,
): AsyncIterable<PrintStatus> {
  const queue: PrintStatus[] = [];
  let wake: (() => void) | null = null;
  let closed = false;
  let failure: StageError | null = null;
  let badFrames = 0;
  let printing: PrintStatus | undefined;
  let idleTimer: ReturnType<typeof setTimeout> | undefined;
  let refreshTimer: ReturnType<typeof setInterval> | undefined;
  let retryTimer: ReturnType<typeof setTimeout> | undefined;
  let ws: WebSocket | undefined;
  const notify = () => {
    wake?.();
    wake = null;
  };
  const stop = () => {
    closed = true;
    notify();
  };
  const fail = (error: StageError) => {
    failure = error;
    stop();
  };
  const restartIdleTimer = () => {
    clearTimeout(idleTimer);
    idleTimer = setTimeout(
      () =>
        fail(
          new StageError(
            "transport",
            `elegoo status from ${redactAddress(address)}: no print status for ${idleTimeoutMs} ms`,
          ),
        ),
      idleTimeoutMs,
    );
  };
  const onFrame = (raw: string) => {
    const read = parsePushFrame(raw);
    badFrames = badCountAfter(read, badFrames);
    switch (read.kind) {
      case "other":
        return;
      case "malformed":
        if (badFrames < MAX_BAD_STATUS_FRAMES) return;
        return fail(
          new StageError(
            "transport",
            `elegoo status from ${redactAddress(address)}: ${badFrames} unreadable frames since the last status, last: ${read.reason}`,
          ),
        );
      case "frame": {
        const status = toPrintStatus(read.frame, { filename, priorTask, printing });
        if (!status) return;
        if (status.state === "printing") printing = status;
        if (read.frame.kind === "status") restartIdleTimer();
        queue.push(status);
        return notify();
      }
      default:
        return exhaustive(read);
    }
  };
  const connect = () => {
    const socket = new WebSocket(socketUrl(address));
    ws = socket;
    const requestStatus = () =>
      socket.send(
        buildCommand(mainboardId, SDCP_CMD.STATUS, {}, randomUUID(), Math.floor(Date.now() / 1000)),
      );
    socket.onopen = () => {
      requestStatus();
      refreshTimer = setInterval(requestStatus, idleTimeoutMs / 2);
    };
    socket.onmessage = (ev) => onFrame(String(ev.data));
    socket.onclose = socket.onerror = () => {
      if (ws !== socket) return;
      ws = undefined;
      socket.close();
      clearInterval(refreshTimer);
      if (!closed) retryTimer = setTimeout(connect, reconnectMs);
    };
  };
  signal?.addEventListener("abort", stop, { once: true });
  restartIdleTimer();
  connect();

  try {
    while (!closed && !signal?.aborted) {
      if (queue.length === 0) await new Promise<void>((r) => (wake = r));
      for (let next = queue.shift(); next !== undefined; next = queue.shift()) yield next;
    }
  } finally {
    closed = true;
    clearTimeout(idleTimer);
    clearTimeout(retryTimer);
    clearInterval(refreshTimer);
    signal?.removeEventListener("abort", stop);
    ws?.close();
  }
  if (failure) throw failure;
}
