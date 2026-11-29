import { describe, expect, spyOn, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { testCtx } from "../../test/helpers/index.ts";
import { StageError } from "../context.js";
import {
  DEFAULT_ENGINE_TIMEOUT_MS,
  ENGINE_LOG,
  engineTimeoutMs,
  MAX_ENGINE_TIMEOUT_MS,
  runEngine,
  settleGroupKills,
} from "./engine";

const alive = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

async function until(check: () => boolean, ms: number, what: string): Promise<void> {
  const deadline = Date.now() + ms;
  while (!check()) {
    if (Date.now() > deadline) throw new Error(`${what} within ${ms} ms`);
    await Bun.sleep(5);
  }
}

describe("an engine that hangs", () => {
  test("is stopped at its bound, with its whole process group, and fails naming the bound", async () => {
    const ctx = testCtx();
    const pids = join(ctx.workDir, "pids");
    const script = `(trap "" TERM; exec sleep 30) </dev/null >/dev/null 2>&1 & echo "$$ $!" > "${pids}"; exec sleep 30`;
    let engine = 0;
    let stubborn = 0;
    try {
      const run = runEngine("slicer", "sh", ["-c", script], ctx, 300).catch((err: unknown) => err);
      await until(
        () => existsSync(pids) && readFileSync(pids, "utf8").trim().includes(" "),
        3000,
        "the engine never started",
      );
      [engine, stubborn] = readFileSync(pids, "utf8").trim().split(" ").map(Number);
      const err = await run;
      expect(err).toBeInstanceOf(StageError);
      expect(String(err)).toContain("ran longer than 300 ms (CONVEYOR_ENGINE_TIMEOUT_MS)");
      expect(ctx.signal.aborted).toBe(false);
      expect(readFileSync(join(ctx.workDir, ENGINE_LOG), "utf8")).toContain(
        "[still running after 300 ms (CONVEYOR_ENGINE_TIMEOUT_MS), stopping it]",
      );
      expect(alive(engine)).toBe(false);
      await settleGroupKills(5000);
      await until(() => !alive(stubborn), 1000, "a grandchild outlived the timeout");
    } finally {
      ctx.abort();
      for (const pid of [engine, stubborn]) if (pid > 1 && alive(pid)) process.kill(pid, "SIGKILL");
      ctx.cleanup();
    }
  });

  test("an engine that finishes inside its bound is not stopped", async () => {
    const ctx = testCtx();
    try {
      expect(await runEngine("slicer", "sh", ["-c", "sleep 0.1; echo ok >&2"], ctx, 5000)).toEqual({
        stderr: "ok\n",
      });
    } finally {
      ctx.cleanup();
    }
  });

  test("an engine that exits on its own clears its timer, whether it passed or failed", async () => {
    const BOUND = 987_654;
    const set = spyOn(globalThis, "setTimeout");
    const cleared = spyOn(globalThis, "clearTimeout");
    const ctx = testCtx();
    try {
      for (const script of ["exit 0", "exit 3"]) {
        set.mockClear();
        cleared.mockClear();
        await runEngine("slicer", "sh", ["-c", script], ctx, BOUND).catch(() => undefined);
        const armed = set.mock.calls.findIndex((call) => call[1] === BOUND);
        expect(armed).toBeGreaterThanOrEqual(0);
        const timer = set.mock.results[armed]?.value;
        expect(cleared.mock.calls.some((call) => call[0] === timer)).toBe(true);
      }
    } finally {
      set.mockRestore();
      cleared.mockRestore();
      ctx.cleanup();
    }
  });
});

describe("CONVEYOR_ENGINE_TIMEOUT_MS", () => {
  test("defaults to an hour when unset or empty", () => {
    expect(engineTimeoutMs({})).toBe(DEFAULT_ENGINE_TIMEOUT_MS);
    expect(engineTimeoutMs({ CONVEYOR_ENGINE_TIMEOUT_MS: " " })).toBe(60 * 60 * 1000);
    expect(engineTimeoutMs({ CONVEYOR_ENGINE_TIMEOUT_MS: "90000" })).toBe(90_000);
    expect(engineTimeoutMs({ CONVEYOR_ENGINE_TIMEOUT_MS: String(MAX_ENGINE_TIMEOUT_MS) })).toBe(
      2 ** 31 - 1,
    );
  });

  test("refuses a value setTimeout can't hold, by name", () => {
    for (const raw of ["abc", "0", "-5", "1.5", "1e6", String(2 ** 31)]) {
      expect(() => engineTimeoutMs({ CONVEYOR_ENGINE_TIMEOUT_MS: raw })).toThrow(
        `CONVEYOR_ENGINE_TIMEOUT_MS must be a whole number of milliseconds from 1 to 2147483647, got ${raw}`,
      );
    }
  });
});
