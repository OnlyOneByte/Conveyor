import { afterAll, describe, expect, spyOn, test } from "bun:test";
import { createHmac } from "node:crypto";
import { JOB_STREAM_CLOSE } from "@conveyor/shared";
import websocket from "@fastify/websocket";
import Fastify from "fastify";
import { AUTH_TEST_SECRET, useAuthTestEnv } from "../test/helpers/auth-env.ts";

const env = useAuthTestEnv();
const auth = await import("./auth");
const { PUBLIC_ROUTE, registerAuthGuard, registerAuthRoutes } = await import("./routes/auth");

const app = Fastify();
await app.register(websocket);
registerAuthGuard(app);
await registerAuthRoutes(app);
app.get("/feed", { websocket: true }, (socket) => socket.send("hello"));
app.get("/open-feed", { ...PUBLIC_ROUTE, websocket: true }, (socket) => socket.send("hello"));
const base = (await app.listen({ host: "127.0.0.1", port: 0 })).replace("http", "ws");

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

async function feed(
  path: string,
  token?: string,
): Promise<{ closed: Promise<number>; ws: WebSocket }> {
  const headers = token ? { cookie: `conveyor_session=${token}` } : undefined;
  const ws = new WebSocket(`${base}${path}`, { headers });
  const closed = new Promise<number>((resolve) => {
    ws.onclose = (event) => resolve(event.code);
  });
  await new Promise<void>((resolve, reject) => {
    ws.onmessage = () => resolve();
    ws.onerror = () => reject(new Error(`${path} failed to open`));
  });
  return { closed, ws };
}

const within = <T>(ms: number, wait: Promise<T>) =>
  Promise.race([wait, Bun.sleep(ms).then(() => `still open after ${ms} ms`)]);

describe("a WebSocket upgraded with a session", () => {
  test("closes with 4401 when that session logs out, and only that one", async () => {
    const [mine, other] = [auth.issueToken(), auth.issueToken()];
    const [mineFeed, otherFeed] = [await feed("/feed", mine), await feed("/feed", other)];
    await fetch(`${base.replace("ws", "http")}/auth/logout`, {
      method: "POST",
      headers: { cookie: `conveyor_session=${mine}` },
    });
    expect(await within(2000, mineFeed.closed)).toBe(JOB_STREAM_CLOSE.sessionEnded);
    expect(await within(200, otherFeed.closed)).toBe("still open after 200 ms");
    auth.revokeToken(other);
    expect(await within(2000, otherFeed.closed)).toBe(JOB_STREAM_CLOSE.sessionEnded);
  });

  test("closes with 4401 once its session expires", async () => {
    const { closed } = await feed("/feed", expiringAt(Date.now() + 300));
    expect(await within(3000, closed)).toBe(JOB_STREAM_CLOSE.sessionEnded);
  });

  test("that closes drops its watch and clears its expiry timer", async () => {
    const setTimer = spyOn(globalThis, "setTimeout");
    const clearTimer = spyOn(globalThis, "clearTimeout");
    const { closed, ws } = await feed("/feed", expiringAt(Date.now() + 60_000));
    const index = setTimer.mock.calls.findIndex(([, ms]) => Number(ms) > 59_000);
    const timer = setTimer.mock.results[index]?.value;
    ws.close();
    await closed;
    await Bun.sleep(50);
    const cleared = clearTimer.mock.calls.some(([id]) => id === timer);
    setTimer.mockRestore();
    clearTimer.mockRestore();
    expect([index >= 0, cleared]).toEqual([true, true]);
  });

  test("on a public route without a session, stays open", async () => {
    const { closed } = await feed("/open-feed");
    expect(await within(200, closed)).toBe("still open after 200 ms");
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
    await Bun.sleep(50);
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
