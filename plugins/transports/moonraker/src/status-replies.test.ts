import { afterEach, beforeEach, expect, test } from "bun:test";
import type { PrintHandle } from "@conveyor/shared";
import { moonraker } from "./index";

const SETTINGS = ["MOONRAKER_POLL_MS", "MOONRAKER_STATUS_TIMEOUT_MS", "MOONRAKER_STATUS_FAILURES"];
const saved = SETTINGS.map((name) => process.env[name]);
let server: ReturnType<typeof Bun.serve> | undefined;

beforeEach(() => {
  process.env.MOONRAKER_POLL_MS = "10";
  process.env.MOONRAKER_STATUS_TIMEOUT_MS = "200";
  process.env.MOONRAKER_STATUS_FAILURES = "3";
});

afterEach(() => {
  server?.stop(true);
  server = undefined;
  SETTINGS.forEach((name, i) => {
    if (saved[i] === undefined) delete process.env[name];
    else process.env[name] = saved[i];
  });
});

const reply = (state: string) =>
  Response.json({
    result: { status: { print_stats: { state }, virtual_sdcard: { progress: 0.4 } } },
  });
const html = () => new Response("<html>502 from a proxy</html>");
const stalled = () =>
  new Response(
    new ReadableStream({
      start: (body) => body.enqueue(new TextEncoder().encode('{"result":')),
    }),
  );

function printer(replies: (() => Response)[]) {
  let polls = 0;
  server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch: () => (replies[polls++] ?? (() => reply("complete")))(),
  });
  const handle: PrintHandle = {
    transportId: "moonraker",
    printerId: "p",
    ref: "a.gcode",
    address: `127.0.0.1:${server.port}`,
  };
  return handle;
}

async function watch(handle: PrintHandle) {
  const states: string[] = [];
  const error = await (async () => {
    for await (const s of moonraker.status(handle)) states.push(s.state);
  })().then(
    () => undefined,
    (e: unknown) => (e instanceof Error ? e.message : String(e)),
  );
  return { states, error };
}

test("an unreadable or stalled reply mid-print counts as one failed poll, and the watch goes on", async () => {
  const handle = printer([() => reply("printing"), html, stalled, () => reply("printing")]);
  expect(await watch(handle)).toEqual({
    states: ["transferring", "printing", "printing", "done"],
    error: undefined,
  });
});

test("unreadable replies up to the failure limit fail the watch by name", async () => {
  const handle = printer([() => reply("printing"), html, html, html]);
  const { states, error } = await watch(handle);
  expect(states).toEqual(["transferring", "printing"]);
  expect(error).toStartWith(
    "[transport] moonraker status query failed: unreadable reply: JSON Parse error",
  );
  expect(error).toEndWith("(3 in a row)");
});

test("a reply that doesn't match the query's shape counts as a failed poll too", async () => {
  const wrong = () => Response.json({ result: { status: { print_stats: { state: 5 } } } });
  const handle = printer([() => reply("printing"), wrong, wrong, wrong]);
  const { error } = await watch(handle);
  expect(error).toStartWith(
    "[transport] moonraker status query failed: moonraker status: unexpected reply",
  );
  expect(error).toEndWith("(3 in a row)");
});
