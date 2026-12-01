import { expect, test } from "bun:test";
import { dbRecordJob, openDb } from "@conveyor/shared/db";
import { DelayedError } from "bullmq";
import { type HeldJob, type HoldWaitDeps, settleHeldCancel, waitOutHold } from "./hold-wait";

function fakeJob(
  id: string,
  timestamp: number,
  printerId: string,
  log: string[],
  promoted: { error?: Error; state?: "delayed" | "waiting" } = {},
): HeldJob {
  return {
    id,
    timestamp,
    data: { printerId },
    getState: async () => promoted.state ?? "delayed",
    promote: async () => {
      if (promoted.error) throw promoted.error;
      log.push(`promote ${id}`);
    },
    moveToDelayed: async (until: number, token?: string) => {
      log.push(`delay ${id} ${until > Date.now() + 1000 ? "later" : "now"} with ${token}`);
    },
  };
}

function deps(delayed: HeldJob[], over: Partial<HoldWaitDeps> = {}): HoldWaitDeps {
  return {
    held: () => null,
    busy: async () => false,
    canceled: async () => false,
    settleCanceled: async () => {},
    shownAs: async () => undefined,
    showQueued: async () => {},
    delayed: async () => delayed,
    printerOf: (job) => String(Reflect.get(Object(job.data), "printerId")),
    ...over,
  };
}

test("a job claimed after the release lets the older waiting jobs for its printer go first, oldest first", async () => {
  const log: string[] = [];
  const oldest = fakeJob("a", 100, "p1", log);
  const older = fakeJob("b", 200, "p1", log);
  const otherPrinter = fakeJob("x", 50, "p2", log);
  const newer = fakeJob("d", 400, "p1", log);
  const claimed = fakeJob("c", 300, "p1", log);
  const waiting = deps([newer, older, otherPrinter, oldest]);
  await expect(waitOutHold(claimed, "lock-c", "p1", waiting)).rejects.toBeInstanceOf(DelayedError);
  expect(log).toEqual(["promote a", "promote b", "delay c now with lock-c"]);
});

test("a job with no older job waiting runs", async () => {
  const log: string[] = [];
  const claimed = fakeJob("a", 100, "p1", log);
  const later = fakeJob("b", 200, "p1", log);
  expect(await waitOutHold(claimed, "t", "p1", deps([later]))).toBe("run");
  expect(log).toEqual([]);
});

test("a held job is shown queued once, then waits again without publishing", async () => {
  const log: string[] = [];
  const shown: string[] = [];
  const claimed = fakeJob("a", 100, "p1", log);
  let current: { state: "queued"; message: string } | undefined;
  const held = deps([], {
    held: () => "may have started",
    shownAs: async () => current,
    showQueued: async (_id, message) => {
      shown.push(message);
      current = { state: "queued", message };
    },
  });
  await expect(waitOutHold(claimed, "lock-1", "p1", held)).rejects.toBeInstanceOf(DelayedError);
  await expect(waitOutHold(claimed, "lock-2", "p1", held)).rejects.toBeInstanceOf(DelayedError);
  expect(shown).toEqual(["waiting: the printer is on hold (may have started)"]);
  expect(log).toEqual(["delay a later with lock-1", "delay a later with lock-2"]);
});

test("a canceled job settles instead of waiting again", async () => {
  const log: string[] = [];
  const settled: string[] = [];
  const claimed = fakeJob("a", 100, "p1", log);
  const held = deps([], {
    held: () => "may have started",
    canceled: async () => true,
    settleCanceled: async (id) => {
      settled.push(id);
    },
  });
  expect(await waitOutHold(claimed, "t", "p1", held)).toBe("canceled");
  expect(settled).toEqual(["a"]);
  expect(log).toEqual([]);
});

test("a job for a busy printer waits in the queue, shown queued, and settles if canceled", async () => {
  const log: string[] = [];
  const shown: string[] = [];
  const settled: string[] = [];
  const claimed = fakeJob("a", 100, "p1", log);
  let canceled = false;
  const busy = deps([], {
    busy: async (printerId) => printerId === "p1",
    showQueued: async (_id, message) => {
      shown.push(message);
    },
    canceled: async () => canceled,
    settleCanceled: async (id) => {
      settled.push(id);
    },
  });
  await expect(waitOutHold(claimed, "lock-1", "p1", busy)).rejects.toBeInstanceOf(DelayedError);
  canceled = true;
  expect(await waitOutHold(claimed, "lock-2", "p1", busy)).toBe("canceled");
  expect([shown, log, settled]).toEqual([
    ["waiting: the printer is busy with another job"],
    ["delay a later with lock-1"],
    ["a"],
  ]);
});

test("a job runs once its printer is free, and a hold's message wins over busy", async () => {
  const log: string[] = [];
  const shown: string[] = [];
  const claimed = fakeJob("a", 100, "p1", log);
  expect(await waitOutHold(claimed, "t", "p1", deps([], { busy: async () => false }))).toBe("run");
  const both = deps([], {
    held: () => "may have started",
    busy: async () => true,
    showQueued: async (_id, message) => {
      shown.push(message);
    },
  });
  await expect(waitOutHold(claimed, "t", "p1", both)).rejects.toBeInstanceOf(DelayedError);
  expect(shown).toEqual(["waiting: the printer is on hold (may have started)"]);
});

const lost = (id: string) => new Error(`Job ${id} is not in the delayed state. promote`);

test("an older job another worker already promoted is left alone, and the rest still go first", async () => {
  const log: string[] = [];
  const taken = fakeJob("a", 100, "p1", log, { error: lost("a"), state: "waiting" });
  const older = fakeJob("b", 200, "p1", log);
  const claimed = fakeJob("c", 300, "p1", log);
  const waiting = deps([taken, older]);
  await expect(waitOutHold(claimed, "lock-c", "p1", waiting)).rejects.toBeInstanceOf(DelayedError);
  expect(log).toEqual(["promote b", "delay c now with lock-c"]);
});

test("a promote that fails while the job is still delayed is not ignored", async () => {
  const log: string[] = [];
  const broken = new Error("Connection is closed.");
  const stuck = fakeJob("a", 100, "p1", log, { error: broken, state: "delayed" });
  const claimed = fakeJob("c", 300, "p1", log);
  await expect(waitOutHold(claimed, "lock-c", "p1", deps([stuck]))).rejects.toBe(broken);
  expect(log).toEqual([]);
});

test("a hold set again with a new reason refreshes the waiting message once", async () => {
  const log: string[] = [];
  const shown: string[] = [];
  const claimed = fakeJob("a", 100, "p1", log);
  let reason = "may have started";
  let current: { state: "queued"; message: string } | undefined;
  const held = deps([], {
    held: () => reason,
    shownAs: async () => current,
    showQueued: async (_id, message) => {
      shown.push(message);
      current = { state: "queued", message };
    },
  });
  await expect(waitOutHold(claimed, "lock-1", "p1", held)).rejects.toBeInstanceOf(DelayedError);
  reason = "the stop wasn't confirmed";
  await expect(waitOutHold(claimed, "lock-2", "p1", held)).rejects.toBeInstanceOf(DelayedError);
  await expect(waitOutHold(claimed, "lock-3", "p1", held)).rejects.toBeInstanceOf(DelayedError);
  expect(shown).toEqual([
    "waiting: the printer is on hold (may have started)",
    "waiting: the printer is on hold (the stop wasn't confirmed)",
  ]);
});

const heldRequest = { generator: { id: "gen" }, printerId: "p1", profileId: "prof" };
const stateOf = (db: ReturnType<typeof openDb>, id: string) =>
  db.query("SELECT state FROM jobs WHERE id = ?").get(id);

test("a held job canceled while it waits is written to history before canceled is announced", async () => {
  const db = openDb(":memory:", {});
  const announced: unknown[] = [];
  const publish = async (jobId: string) => {
    announced.push(stateOf(db, jobId));
    return true;
  };
  await settleHeldCancel(() => db, publish, heldRequest)("j-held");
  expect(announced).toEqual([{ state: "canceled" }]);
  db.close();
});

test("a held job that already ended keeps its ending when a late cancel settles it", async () => {
  const db = openDb(":memory:", {});
  dbRecordJob(db, {
    id: "j-failed",
    generatorId: "gen",
    printerId: "p1",
    profileId: "prof",
    state: "failed",
  });
  const announced: string[] = [];
  await settleHeldCancel(
    () => db,
    async (jobId) => announced.push(jobId),
    heldRequest,
  )("j-failed");
  expect([stateOf(db, "j-failed"), announced]).toEqual([{ state: "failed" }, []]);
  db.close();
});
