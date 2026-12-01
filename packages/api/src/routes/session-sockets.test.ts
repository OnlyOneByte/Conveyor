import { afterEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { JOB_STREAM_CLOSE } from "@conveyor/shared";
import { z } from "zod";
import { type BootedApi, bootApi, job, login } from "../../test/helpers/booted-api.ts";

const PASSWORD = "sockets-test-password";
const stops: (() => Promise<void>)[] = [];
afterEach(async () => {
  for (const stop of stops.splice(0)) await stop();
});

async function boot(env: Record<string, string> = {}): Promise<BootedApi> {
  const dir = mkdtempSync(join(tmpdir(), "conveyor-api-session-sockets-"));
  const api = await bootApi(dir, {
    CONVEYOR_QUEUE: "sqlite",
    CONVEYOR_AUTH: "enabled",
    CONVEYOR_PASSWORD: PASSWORD,
    CONVEYOR_AUTH_SECRET: "sockets-test-secret-sockets-test-secret",
    ...env,
  });
  stops.push(async () => {
    await api.stop();
    rmSync(dir, { recursive: true, force: true });
  });
  return api;
}

async function openStream(base: string, cookie: string): Promise<{ closed: Promise<number> }> {
  const posted = await fetch(`${base}/jobs`, {
    method: "POST",
    headers: { cookie, "content-type": "application/json" },
    body: JSON.stringify(job),
  });
  const { jobId } = z.object({ jobId: z.string() }).parse(await posted.json());
  const ws = new WebSocket(`${base.replace("http", "ws")}/jobs/${jobId}/ws`, {
    headers: { cookie },
  });
  const closed = new Promise<number>((resolve) => {
    ws.onclose = (event) => resolve(event.code);
  });
  await new Promise<void>((resolve, reject) => {
    ws.onmessage = () => resolve();
    ws.onerror = () => reject(new Error("job stream failed to open"));
  });
  stops.push(async () => ws.close());
  return { closed };
}

const within = <T>(ms: number, wait: Promise<T>) =>
  Promise.race([
    wait,
    new Promise<string>((resolve) => setTimeout(() => resolve(`still open after ${ms} ms`), ms)),
  ]);

describe("a job stream opened with a session", () => {
  test("closes when that session logs out", async () => {
    const { base } = await boot();
    const cookie = await login(base, PASSWORD);
    const { closed } = await openStream(base, cookie);
    await fetch(`${base}/auth/logout`, { method: "POST", headers: { cookie } });
    expect(await within(3000, closed)).toBe(JOB_STREAM_CLOSE.sessionEnded);
  }, 15_000);

  test("stays open when another session logs out", async () => {
    const { base } = await boot();
    const cookie = await login(base, PASSWORD);
    const other = await login(base, PASSWORD);
    const { closed } = await openStream(base, cookie);
    await fetch(`${base}/auth/logout`, { method: "POST", headers: { cookie: other } });
    expect(await within(500, closed)).toBe("still open after 500 ms");
  }, 15_000);

  test("closes when that session expires", async () => {
    const { base } = await boot({ CONVEYOR_SESSION_TTL_MS: "2000" });
    const cookie = await login(base, PASSWORD);
    const { closed } = await openStream(base, cookie);
    expect(await within(5000, closed)).toBe(JOB_STREAM_CLOSE.sessionEnded);
  }, 15_000);
});
