import { afterEach, beforeEach, expect, test } from "bun:test";
import type { PrintStatus } from "@conveyor/shared";
import { cleanup, db, dir, enqueue, row, setup, until } from "../test/helpers/loop-harness";
import { buildDeps, harness } from "../test/helpers/pipeline-harness";
import { startQueueWorker } from "./loop";

beforeEach(setup);
afterEach(cleanup);

type Status = (handle?: unknown, signal?: AbortSignal) => AsyncIterable<PrintStatus>;

function worker(owner: string, status: Status, filamentReads: string[]) {
  const base = buildDeps(harness({ status }), { status });
  return startQueueWorker({
    db,
    owner,
    concurrency: 1,
    dataDir: dir,
    base: {
      ...base,
      resolveJobTarget: (r) => {
        const target = base.resolveJobTarget(r);
        if (!target) throw new Error("no target");
        return { ...target, printerId: r.printerId };
      },
      readFilament: async (path) => {
        filamentReads.push(path);
        return { grams: 12 };
      },
      log: () => {},
    },
    claimIdleMs: 10,
    tickMs: 10,
    renewEvery: 3,
    reapMs: 20,
    progressFlushMs: 10,
  });
}

async function* printingUntilStopped(_h?: unknown, signal?: AbortSignal) {
  yield { state: "printing", progress: 0.1 } satisfies PrintStatus;
  await new Promise((stopped) => signal?.addEventListener("abort", stopped, { once: true }));
}

async function* done() {
  yield { state: "done" } satisfies PrintStatus;
}

test("a print resumed after a worker restart keeps its model, G-code and filament use", async () => {
  enqueue("a");
  const first = worker("w1", printingUntilStopped, []);
  await until(() => row("a").state === "printing" && row("a").submitted_at !== null);
  await first.stop();
  const reads: string[] = [];
  const second = worker("w2", done, reads);
  await until(() => row("a").state === "done");
  await second.stop();
  const settled = row("a");
  expect(settled.model_path).toBe("/tmp/model.stl");
  expect(settled.gcode_path).toBe("/tmp/model.gcode");
  expect(reads).toEqual(["/tmp/model.gcode"]);
  expect(JSON.parse(String(settled.filament_json))).toEqual({ grams: 12 });
});
