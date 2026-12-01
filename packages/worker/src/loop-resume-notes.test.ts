import { afterEach, beforeEach, expect, test } from "bun:test";
import { note, noteText, type PrintStatus } from "@conveyor/shared";
import { cleanup, db, dir, enqueue, row, setup, until } from "../test/helpers/loop-harness";
import { buildDeps, type HarnessOptions, harness } from "../test/helpers/pipeline-harness";
import { startQueueWorker } from "./loop";

beforeEach(setup);
afterEach(cleanup);

type Status = (handle?: unknown, signal?: AbortSignal) => AsyncIterable<PrintStatus>;

type Extra = HarnessOptions & { readFilament?: (path: string) => Promise<undefined> };

function worker(owner: string, status: Status, { readFilament, ...extra }: Extra = {}) {
  const opts = { status, ...extra };
  const base = buildDeps(harness(opts), opts);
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
      readFilament: readFilament ?? base.readFilament,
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

test("a print resumed after a worker restart keeps the first attempt's notes", async () => {
  enqueue("a");
  const first = worker("w1", printingUntilStopped, {
    profileCleanup: async () => {
      throw new Error("EBUSY: profile in use");
    },
  });
  await until(() => row("a").state === "printing" && row("a").submitted_at !== null);
  await first.stop();
  const second = worker("w2", done);
  await until(() => row("a").state === "done");
  await second.stop();
  expect(String(row("a").notes)).toContain(
    noteText(note("profileNotRemoved", "EBUSY: profile in use")),
  );
});

test("a note both attempts wrote is kept once", async () => {
  enqueue("a");
  const unreadable = async () => {
    throw new Error("no such file");
  };
  const first = worker("w1", printingUntilStopped, { readFilament: unreadable });
  await until(() => row("a").state === "printing" && row("a").submitted_at !== null);
  await first.stop();
  const second = worker("w2", done, { readFilament: unreadable });
  await until(() => row("a").state === "done");
  await second.stop();
  expect(row("a").notes).toBe(noteText(note("filamentNotRead", "no such file")));
});

test("a failed resume puts its own reason first, then the first attempt's notes", async () => {
  enqueue("a");
  const first = worker("w1", printingUntilStopped, {
    profileCleanup: async () => {
      throw new Error("EBUSY: profile in use");
    },
  });
  await until(() => row("a").state === "printing" && row("a").submitted_at !== null);
  await first.stop();
  const second = worker("w2", async function* () {
    yield* [];
    throw new Error("socket closed");
  });
  await until(() => row("a").state === "failed");
  await second.stop();
  const [reason, ...rest] = String(row("a").notes).split("; ");
  expect(reason).toStartWith("resume failed");
  expect(rest).toContain(noteText(note("profileNotRemoved", "EBUSY: profile in use")));
});

test("the first attempt's notes come before the resumed run's own", async () => {
  enqueue("a");
  const first = worker("w1", printingUntilStopped, {
    profileCleanup: async () => {
      throw new Error("EBUSY: profile in use");
    },
  });
  await until(() => row("a").state === "printing" && row("a").submitted_at !== null);
  await first.stop();
  const second = worker("w2", done, {
    readFilament: async () => {
      throw new Error("no such file");
    },
  });
  await until(() => row("a").state === "done");
  await second.stop();
  expect(row("a").notes).toBe(
    `${noteText(note("profileNotRemoved", "EBUSY: profile in use"))}; ${noteText(note("filamentNotRead", "no such file"))}`,
  );
});
