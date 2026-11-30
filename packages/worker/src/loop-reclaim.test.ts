import { afterEach, beforeEach, expect, test } from "bun:test";
import type { PrintStatus } from "@conveyor/shared";
import { cleanup, enqueue, logs, row, setup, start, until } from "../test/helpers/loop-harness";

beforeEach(setup);
afterEach(cleanup);

const printing: PrintStatus = { state: "printing" };

function slowClosingStream() {
  const opened = { count: 0 };
  const status = (_h: unknown, signal?: AbortSignal): AsyncIterable<PrintStatus> => ({
    [Symbol.asyncIterator]() {
      opened.count++;
      let first = true;
      return {
        next: () => {
          if (first) {
            first = false;
            return Promise.resolve({ done: false, value: printing });
          }
          return new Promise((_, reject) =>
            signal?.addEventListener("abort", () => reject(new Error("aborted")), { once: true }),
          );
        },
        return: () => Bun.sleep(100).then(() => ({ done: true as const, value: undefined })),
      };
    },
  });
  return { opened, status };
}

test("a run that lost its lease doesn't untrack the same worker's new run of that job", async () => {
  let offset = 0;
  const timing = { leaseMs: 30_000, backoffBaseMs: 5_000, now: () => Date.now() + offset };
  const { opened, status } = slowClosingStream();
  enqueue("a");
  const { worker } = start({ status }, { concurrency: 1, timing });
  await until(() => row("a").state === "printing" && row("a").submitted_at !== null);
  offset = -60_000;
  await until(() => opened.count === 2);
  await until(() => logs.filter((line) => line.endsWith(": job lease lost")).length > 0);
  expect(row("a").lease_owner).toBe("w1");
  await worker.stop();
  expect(row("a").state).toBe("printing");
  expect(row("a").lease_owner).toBeNull();
});
