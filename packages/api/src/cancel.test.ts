import { describe, expect, test } from "bun:test";
import type { JobRequest, JobState, JobStatusEvent } from "@conveyor/shared";
import { dbRecordJob, openDb } from "@conveyor/shared/db";
import { type CancelableJob, type CancelDeps, cancelJob, settleQueuedCancelOn } from "./cancel";

const data: JobRequest = { generator: { id: "gen" }, printerId: "p1", profileId: "prof" };

function setup(opts: {
  state?: string;
  snapshot?: JobState;
  finalOnReread?: JobState;
  removeThrows?: boolean;
}) {
  const calls = { requested: 0, removed: 0, settled: 0 };
  let snapshot: JobStatusEvent | undefined = opts.snapshot
    ? { jobId: "j", state: opts.snapshot, at: 1 }
    : undefined;
  let reads = 0;
  const state = opts.state;
  const job: CancelableJob | undefined = state
    ? {
        data,
        getState: async () => state,
        remove: async () => {
          if (opts.removeThrows) throw new Error("job is locked");
          calls.removed++;
        },
      }
    : undefined;
  const deps: CancelDeps = {
    getJob: async () => job,
    readSnapshot: async () => {
      reads++;
      if (opts.finalOnReread && reads > 1)
        snapshot = { jobId: "j", state: opts.finalOnReread, at: 3 };
      return snapshot;
    },
    requestCancel: async () => {
      calls.requested++;
    },
    settleCanceled: async () => {
      calls.settled++;
      snapshot = { jobId: "j", state: "canceled", at: 2 };
      return true;
    },
  };
  return { calls, deps };
}

describe("cancelJob", () => {
  test.each(["waiting", "delayed", "prioritized"])(
    "removes a %s job and settles it",
    async (state) => {
      const { calls, deps } = setup({ state });
      const res = await cancelJob("j", deps);
      expect(res.code).toBe(200);
      expect(res.body.state).toBe("canceled");
      expect(calls).toEqual({ requested: 1, removed: 1, settled: 1 });
    },
  );

  test("signals an active job through the durable flag", async () => {
    const { calls, deps } = setup({ state: "active", snapshot: "printing" });
    const res = await cancelJob("j", deps);
    expect(res.code).toBe(202);
    expect(res.body.state).toBe("canceling");
    expect(calls).toEqual({ requested: 1, removed: 0, settled: 0 });
  });

  test("a job picked up between lookup and remove falls back to the signal", async () => {
    const { calls, deps } = setup({ state: "waiting", removeThrows: true });
    const res = await cancelJob("j", deps);
    expect(res.code).toBe(202);
    expect(calls).toEqual({ requested: 1, removed: 0, settled: 0 });
  });

  test.each(["done", "failed", "canceled"] as const)(
    "a %s job stays final and cancel is a no-op",
    async (snapshot) => {
      const { calls, deps } = setup({ state: "completed", snapshot });
      const res = await cancelJob("j", deps);
      expect(res.code).toBe(200);
      expect(res.body.state).toBe(snapshot);
      expect(calls).toEqual({ requested: 0, removed: 0, settled: 0 });
    },
  );

  test("cancel twice is idempotent", async () => {
    const { calls, deps } = setup({ state: "waiting" });
    await cancelJob("j", deps);
    const again = await cancelJob("j", deps);
    expect(again.code).toBe(200);
    expect(again.body.state).toBe("canceled");
    expect(calls.settled).toBe(1);
  });

  test("a job gone from the queue but still printing gets the durable flag", async () => {
    const { calls, deps } = setup({ snapshot: "printing" });
    const res = await cancelJob("j", deps);
    expect(res).toEqual({ code: 202, body: { ok: true, jobId: "j", state: "canceling" } });
    expect(calls).toEqual({ requested: 1, removed: 0, settled: 0 });
  });

  test("a queue job that completes while being canceled answers with its final state", async () => {
    const { calls, deps } = setup({
      state: "completed",
      snapshot: "transferring",
      finalOnReread: "done",
    });
    const res = await cancelJob("j", deps);
    expect(res).toEqual({ code: 200, body: { ok: true, jobId: "j", state: "done" } });
    expect(calls).toEqual({ requested: 1, removed: 0, settled: 0 });
  });

  test("an unknown id is a 404", async () => {
    const { calls, deps } = setup({});
    const res = await cancelJob("nope", deps);
    expect(res.code).toBe(404);
    expect(calls.requested).toBe(0);
  });
});

describe("settling a queued job canceled on the Redis queue", () => {
  const stateOf = (db: ReturnType<typeof openDb>, id: string) =>
    db.query("SELECT state FROM jobs WHERE id = ?").get(id);

  test("writes history as canceled before it announces the canceled status", async () => {
    const db = openDb(":memory:", {});
    let atAnnounce: unknown = "never announced";
    const commands = {
      eval: async () => {
        atAnnounce = stateOf(db, "j-queued");
        return 1;
      },
    };
    expect(await settleQueuedCancelOn(commands, () => db)("j-queued", data)).toBe(true);
    expect(atAnnounce).toEqual({ state: "canceled" });
    db.close();
  });

  test("a second cancel of the same job announces nothing and keeps the first one's row", async () => {
    const db = openDb(":memory:", {});
    await settleQueuedCancelOn({ eval: async () => 1 }, () => db)("j-twice", data);
    let evals = 0;
    const again = { eval: async () => ++evals };
    expect(await settleQueuedCancelOn(again, () => db)("j-twice", data)).toBe(false);
    expect([stateOf(db, "j-twice"), evals]).toEqual([{ state: "canceled" }, 0]);
    db.close();
  });

  test("leaves a job that already ended as it ended", async () => {
    const db = openDb(":memory:", {});
    dbRecordJob(db, {
      id: "j-done",
      generatorId: "gen",
      printerId: "p1",
      profileId: "prof",
      state: "done",
    });
    let evals = 0;
    const commands = { eval: async () => ++evals };
    expect(await settleQueuedCancelOn(commands, () => db)("j-done", data)).toBe(false);
    expect([stateOf(db, "j-done"), evals]).toEqual([{ state: "done" }, 0]);
    db.close();
  });
});
