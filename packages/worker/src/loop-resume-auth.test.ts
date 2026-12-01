import { afterEach, beforeEach, expect, test } from "bun:test";
import {
  type PrintHandle,
  type PrintStatus,
  StageError,
  type TransportPlugin,
} from "@conveyor/shared";
import { cleanup, db, dir, enqueue, row, setup, until } from "../test/helpers/loop-harness";
import { buildDeps, harness } from "../test/helpers/pipeline-harness";
import { startQueueWorker } from "./loop";

beforeEach(setup);
afterEach(cleanup);

const WITH_AUTH = "http://admin:S3cret@10.0.0.9:7125";

type Status = (handle: PrintHandle, signal?: AbortSignal) => AsyncIterable<PrintStatus>;

interface Options {
  address?: string;
  profileCleanup?: () => Promise<void>;
}

function worker(
  owner: string,
  status: Status,
  { address = WITH_AUTH, profileCleanup }: Options = {},
) {
  const opts = { status, ...(profileCleanup ? { profileCleanup } : {}) };
  const base = buildDeps(harness(opts), opts);
  const fake = base.registry.transports.get("tr");
  if (!fake) throw new Error("no fake transport");
  const transport: TransportPlugin = {
    ...fake,
    submit: async (gcode, target, ctx) => ({
      ...(await fake.submit(gcode, target, ctx)),
      address: target.address,
    }),
  };
  base.registry.transports.set("tr", transport);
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
      resolvePrinter: async (id) => ({ id, transportId: "tr", address }),
      log: () => {},
    },
    claimIdleMs: 10,
    tickMs: 10,
    renewEvery: 3,
    reapMs: 20,
    progressFlushMs: 10,
  });
}

test("the stored print handle has no password, and the resumed run gets it back", async () => {
  enqueue("a");
  const first = worker("w1", async function* (_h, signal) {
    yield { state: "printing", progress: 0.1 };
    await new Promise((stopped) => signal?.addEventListener("abort", stopped, { once: true }));
  });
  await until(() => row("a").state === "printing" && row("a").submitted_at !== null);
  await first.stop();
  expect(String(row("a").print_handle_json)).not.toContain("S3cret");
  expect(JSON.parse(String(row("a").print_handle_json)).address).toBe("http://10.0.0.9:7125");
  const seen: (string | undefined)[] = [];
  const second = worker("w2", async function* (handle) {
    seen.push(handle.address);
    yield { state: "done" };
  });
  await until(() => row("a").state === "done");
  await second.stop();
  expect(seen).toEqual([WITH_AUTH]);
});

test("a transport error that names the address is stored without the password", async () => {
  enqueue("a");
  const w = worker("w1", async function* () {
    yield* [];
    throw new StageError("transport", `printer ${WITH_AUTH} refused the job`);
  });
  await until(() => row("a").state === "failed");
  await w.stop();
  const events = db.query<{ event: string }, []>("SELECT event FROM job_events").all();
  const stored = `${row("a").error_json} ${row("a").notes} ${row("a").message} ${JSON.stringify(events)}`;
  expect(stored).not.toContain("S3cret");
  expect(String(row("a").error_json)).toContain("http://***@10.0.0.9:7125");
});

test("a printer moved to a new host after submit is watched at the old host, without the password", async () => {
  enqueue("a");
  const first = worker("w1", async function* (_h, signal) {
    yield { state: "printing", progress: 0.1 };
    await new Promise((stopped) => signal?.addEventListener("abort", stopped, { once: true }));
  });
  await until(() => row("a").state === "printing" && row("a").submitted_at !== null);
  await first.stop();
  const seen: (string | undefined)[] = [];
  const moved = "http://admin:S3cret@10.0.0.10:7125";
  const second = worker(
    "w2",
    async function* (handle) {
      seen.push(handle.address);
      yield { state: "done" };
    },
    { address: moved },
  );
  await until(() => row("a").state === "done");
  await second.stop();
  expect(seen).toEqual(["http://10.0.0.9:7125"]);
});

test("a note that names the address is stored without the password", async () => {
  enqueue("a");
  const w = worker(
    "w1",
    async function* () {
      yield { state: "done" };
    },
    {
      profileCleanup: async () => {
        throw new Error(`profile still open on ${WITH_AUTH}`);
      },
    },
  );
  await until(() => row("a").state === "done");
  await w.stop();
  expect(String(row("a").notes)).toContain("http://***@10.0.0.9:7125");
  expect(String(row("a").notes)).not.toContain("S3cret");
});
