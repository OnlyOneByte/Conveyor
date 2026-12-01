import { afterAll, afterEach, describe, expect, setSystemTime, spyOn, test } from "bun:test";
import { createHmac } from "node:crypto";
import { JOB_STREAM_CLOSE } from "@conveyor/shared";
import websocket, { type WebSocket as ServerSocket } from "@fastify/websocket";
import Fastify from "fastify";
import { AUTH_TEST_SECRET, useAuthTestEnv } from "../test/helpers/auth-env.ts";

const env = useAuthTestEnv();
const auth = await import("./auth");
const { PUBLIC_ROUTE, registerAuthGuard, registerAuthRoutes } = await import("./routes/auth");

const app = Fastify();
await app.register(websocket);
registerAuthGuard(app);
await registerAuthRoutes(app);
let serverClosed = () => {};
const echo = (socket: ServerSocket) => {
  socket.send("hello");
  socket.on("message", (message: Buffer) => socket.send(String(message)));
  socket.on("close", () => serverClosed());
};
app.get("/feed", { websocket: true }, echo);
app.get("/open-feed", { ...PUBLIC_ROUTE, websocket: true }, echo);
const base = (await app.listen({ host: "127.0.0.1", port: 0 })).replace("http", "ws");

afterEach(() => setSystemTime());

afterAll(async () => {
  await app.close();
  env.restore();
});

const sidOf = (token: string): string =>
  JSON.parse(Buffer.from(token.split(".")[0] ?? "", "base64url").toString()).sid;

function expiringAt(exp: number): string {
  const data = Buffer.from(JSON.stringify({ exp, sid: sidOf(auth.issueToken()) })).toString(
    "base64url",
  );
  return `${data}.${createHmac("sha256", AUTH_TEST_SECRET).update(data).digest("base64url")}`;
}

async function feed(path: string, token?: string) {
  const headers = token ? { cookie: `conveyor_session=${token}` } : undefined;
  const ws = new WebSocket(`${base}${path}`, { headers });
  const closed = new Promise<number>((resolve) => {
    ws.onclose = (event) => resolve(event.code);
  });
  await new Promise<void>((resolve, reject) => {
    ws.onmessage = () => resolve();
    ws.onerror = () => reject(new Error(`${path} failed to open`));
  });
  const echoed = (text: string) =>
    Promise.race([
      new Promise<string>((resolve) => {
        ws.onmessage = (message) => resolve(String(message.data));
        ws.send(text);
      }),
      closed.then((code) => `closed with ${code}`),
    ]);
  return { closed, ws, echoed };
}

function expiryTimers() {
  const set = spyOn(globalThis, "setTimeout");
  const clear = spyOn(globalThis, "clearTimeout");
  const index = () =>
    set.mock.calls.findIndex(([, ms]) => Number(ms) > 30_000 && Number(ms) <= 60_001);
  return {
    armed: () =>
      set.mock.calls.filter(([, ms]) => Number(ms) > 30_000 && Number(ms) <= 60_001).length,
    fire() {
      const run = set.mock.calls[index()]?.[0];
      if (typeof run === "function") run();
    },
    cleared: () => clear.mock.calls.some(([id]) => id === set.mock.results[index()]?.value),
    restore() {
      set.mockRestore();
      clear.mockRestore();
    },
  };
}

describe("a WebSocket upgraded with a session", () => {
  test("closes with 4401 when that session logs out, and only that one", async () => {
    const [mine, other] = [auth.issueToken(), auth.issueToken()];
    const [mineFeed, otherFeed] = [await feed("/feed", mine), await feed("/feed", other)];
    await fetch(`${base.replace("ws", "http")}/auth/logout`, {
      method: "POST",
      headers: { cookie: `conveyor_session=${mine}` },
    });
    expect(await mineFeed.closed).toBe(JOB_STREAM_CLOSE.sessionEnded);
    expect(await otherFeed.echoed("still here")).toBe("still here");
    auth.revokeToken(other);
    expect(await otherFeed.closed).toBe(JOB_STREAM_CLOSE.sessionEnded);
  });

  test("closes with 4401 once its session expires", async () => {
    const exp = Date.now() + 60_000;
    const timers = expiryTimers();
    const { closed } = await feed("/feed", expiringAt(exp));
    expect(timers.armed()).toBe(1);
    setSystemTime(new Date(exp + 1));
    timers.fire();
    timers.restore();
    expect(await closed).toBe(JOB_STREAM_CLOSE.sessionEnded);
  });

  test("that closes drops its watch and clears its expiry timer", async () => {
    const timers = expiryTimers();
    const { closed, ws } = await feed("/feed", expiringAt(Date.now() + 60_000));
    const seenByServer = new Promise<void>((resolve) => {
      serverClosed = resolve;
    });
    ws.close();
    await Promise.all([closed, seenByServer]);
    const result = [timers.armed(), timers.cleared()];
    timers.restore();
    expect(result).toEqual([1, true]);
  });

  test("on a public route without a session, stays open", async () => {
    const { echoed } = await feed("/open-feed");
    expect(await echoed("still here")).toBe("still here");
  });
});

describe("untilSessionEnds", () => {
  test("ends at once for a session that is already over", () => {
    const token = auth.issueToken();
    auth.revokeToken(token);
    const ended: string[] = [];
    auth.untilSessionEnds(token, () => ended.push("revoked"));
    auth.untilSessionEnds("not.a-token", () => ended.push("forged"));
    expect(ended).toEqual(["revoked", "forged"]);
  });

  test("waits for an expiry past the longest timer instead of ending at once", async () => {
    const token = expiringAt(Date.now() + 2 ** 32);
    let ended = 0;
    const timers = spyOn(globalThis, "setTimeout");
    auth.untilSessionEnds(token, () => ended++);
    const delays = timers.mock.calls.map(([, ms]) => ms);
    timers.mockRestore();
    expect([ended, delays]).toEqual([0, [2 ** 31 - 1]]);
    auth.revokeToken(token);
    expect(ended).toBe(1);
  });

  test("calls nothing once stopped", () => {
    const token = auth.issueToken();
    let ended = 0;
    auth.untilSessionEnds(token, () => ended++)();
    auth.revokeToken(token);
    expect(ended).toBe(0);
  });
});
