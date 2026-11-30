import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import type { PrintStatus } from "@conveyor/shared";
import { OTHER_FILE } from "./history.ts";
import { moonraker as plugin } from "./index.ts";

const cleanups: (() => void)[] = [];
beforeEach(() => {
  const before = process.env.MOONRAKER_POLL_MS;
  process.env.MOONRAKER_POLL_MS = "1";
  cleanups.push(() => {
    if (before === undefined) delete process.env.MOONRAKER_POLL_MS;
    else process.env.MOONRAKER_POLL_MS = before;
  });
});
afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup();
});

type Job = { filename: string; status: string };

const stats = (state: string, progress = 0.4) => ({
  print_stats: { state },
  virtual_sdcard: { progress },
});
const job = (status: string, filename = "conveyor-j1.gcode") => ({ filename, status });

function printer(polls: Record<string, unknown>[], jobs: Job[]) {
  const asked: string[] = [];
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch(req) {
      const url = new URL(req.url);
      if (url.pathname === "/server/history/list") {
        asked.push(url.search);
        return Response.json({ result: { count: jobs.length, jobs } });
      }
      const poll = polls.length > 1 ? polls.shift() : polls[0];
      return Response.json({ result: { status: poll } });
    },
  });
  cleanups.push(() => server.stop(true));
  const handle = {
    transportId: "moonraker",
    printerId: "p1",
    ref: "conveyor-j1.gcode",
    address: `127.0.0.1:${server.port}`,
  };
  return { asked, handle };
}

async function ending(polls: Record<string, unknown>[], jobs: Job[]) {
  const { asked, handle } = printer([...polls], jobs);
  const out: PrintStatus[] = [];
  for await (const s of plugin.status(handle)) out.push(s);
  return { last: out.at(-1), asked };
}

describe("a poll that finds another file on the printer", () => {
  const OTHER = [{ print_stats: { state: "printing", filename: "benchy.gcode" } }];

  test("settles from the job history, never reporting that print as this job's", async () => {
    const { asked, handle } = printer([...OTHER], [job("cancelled")]);
    const out: PrintStatus[] = [];
    for await (const s of plugin.status(handle)) out.push(s);
    expect(out).toEqual([
      { state: "transferring" },
      { state: "canceled", message: "print cancelled on printer" },
    ]);
    expect(asked).toHaveLength(1);
  });

  test("fails naming the file when the history has no end for this print", async () => {
    const { last } = await ending(OTHER, [job("completed", "benchy.gcode")]);
    expect(last).toEqual({
      state: "failed",
      message: `${OTHER_FILE} benchy.gcode (job history: no history entry for conveyor-j1.gcode)`,
    });
  });

  test("this job's own file name is followed as before", async () => {
    const ours = (state: string, progress: number) => ({
      print_stats: { state, filename: "conveyor-j1.gcode" },
      virtual_sdcard: { progress },
    });
    const { last, asked } = await ending(
      [ours("printing", 0.5), ours("complete", 1)],
      [job("error")],
    );
    expect(last).toEqual({ state: "done", progress: 1 });
    expect(asked).toEqual([]);
  });

  test("an empty filename, as after a reset, isn't another file", async () => {
    const polls = [{ print_stats: { state: "printing", filename: "" } }, stats("complete", 1)];
    const { last, asked } = await ending(polls, [job("error")]);
    expect(last).toEqual({ state: "done", progress: 1 });
    expect(asked).toEqual([]);
  });
});
