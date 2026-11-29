import { randomUUID } from "node:crypto";
import { StageError } from "@conveyor/shared";
import { formatHostPort, hostPortOf, parseHostPort } from "@conveyor/shared/address";
import { AckFrame, decodeFrame, ReplyFrame } from "./frames.js";
import { buildCommand, exhaustive, type SdcpRead } from "./sdcp.js";
import { wsPort } from "./settings.js";

const COMMAND_TIMEOUT_MS = 15000;

export class SdcpRejectedError extends StageError {
  constructor(message: string) {
    super("transport", message);
  }
}

interface SdcpCommand {
  mainboardId: string;
  cmd: number;
  data: Record<string, unknown>;
}

export function printerEndpoint(address: string, ip?: string): string {
  const hostPort = hostPortOf(address);
  const parsed = parseHostPort(hostPort, wsPort(), hostPort === address ? undefined : address);
  if (parsed.kind === "invalid")
    throw new StageError("transport", `elegoo printer address ${parsed.reason}`);
  return formatHostPort(ip ?? parsed.host, parsed.port);
}

export function socketUrl(address: string): string {
  return `ws://${printerEndpoint(address)}/websocket`;
}

function nowMs(): number {
  return Date.now();
}

export function ackCode(raw: string, requestId: string): SdcpRead<number> {
  const decoded = decodeFrame(AckFrame, raw);
  if (decoded.kind === "malformed" && !raw.includes(requestId))
    return { kind: "other", reason: decoded.reason };
  if (decoded.kind === "malformed") return decoded;
  const data = decoded.value.Data;
  const ackId = data?.RequestID ?? data?.Data?.RequestID;
  if (ackId !== requestId) return { kind: "other", reason: "not an ack for this request" };
  return { kind: "frame", frame: data?.Data?.Ack ?? data?.Ack ?? 0 };
}

function replyData(raw: string): unknown {
  const decoded = decodeFrame(ReplyFrame, raw);
  return decoded.kind === "decoded" ? decoded.value.Data?.Data : undefined;
}

interface SendOptions {
  onSent?: () => void;
  signal?: AbortSignal;
  timeoutMs?: number;
}

export function sendCommand(
  address: string,
  { mainboardId, cmd, data }: SdcpCommand,
  requireAck = false,
  { onSent, signal, timeoutMs = COMMAND_TIMEOUT_MS }: SendOptions = {},
): Promise<unknown> {
  return new Promise((resolve, reject) => {
    let sent = false;
    const abandoned = () =>
      new StageError(
        "transport",
        `elegoo cmd ${cmd} abandoned ${sent ? "before its ack" : "before it was sent"}`,
      );
    if (signal?.aborted) return reject(abandoned());
    const ws = new WebSocket(socketUrl(address));
    const requestId = randomUUID();
    let settled = false;
    const done = (err?: Error, reply?: unknown) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      signal?.removeEventListener("abort", abandon);
      ws.close();
      if (err) reject(err);
      else resolve(reply);
    };
    const abandon = () => done(abandoned());
    signal?.addEventListener("abort", abandon, { once: true });
    const timer = setTimeout(
      () => done(new StageError("transport", `elegoo cmd ${cmd} timed out after ${timeoutMs} ms`)),
      timeoutMs,
    );
    ws.onopen = () => {
      if (settled) return;
      ws.send(buildCommand(mainboardId, cmd, data, requestId, Math.floor(nowMs() / 1000)));
      sent = true;
      onSent?.();
    };
    ws.onmessage = (ev) => {
      const reply = ackCode(String(ev.data), requestId);
      switch (reply.kind) {
        case "other":
          return;
        case "malformed":
          return done(
            new StageError("transport", `elegoo cmd ${cmd}: unreadable reply: ${reply.reason}`),
          );
        case "frame":
          return reply.frame === 0
            ? done(undefined, replyData(String(ev.data)))
            : done(new SdcpRejectedError(`elegoo cmd ${cmd} rejected (ack ${reply.frame})`));
        default:
          return exhaustive(reply);
      }
    };
    ws.onerror = () =>
      done(new StageError("transport", `elegoo WS error to ${printerEndpoint(address)}`));
    ws.onclose = () =>
      done(
        requireAck
          ? new StageError("transport", `elegoo cmd ${cmd}: socket closed before the printer acked`)
          : undefined,
      );
  });
}
