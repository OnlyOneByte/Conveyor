import { afterEach, describe, expect, test } from "bun:test";
import { type QueueHarness, queueHarness } from "../../test/helpers/queue.ts";
import { claimJob } from "./lease.ts";
import { cancelRestoredJobs } from "./restore.ts";
import { tailEvents } from "./status.ts";

let h: QueueHarness;
afterEach(() => h.close());

const states = () =>
  h.db
    .query<{ id: string; state: string }, []>("SELECT id, state FROM jobs ORDER BY id")
    .all()
    .map((row) => `${row.id}:${row.state}`);

describe("cancelRestoredJobs", () => {
  test("cancels every job a restored backup would otherwise run, so no worker claims one", () => {
    h = queueHarness();
    h.enqueue("a");
    h.enqueue("b");
    h.advance(1);
    h.enqueue("c");
    h.enqueue("d");
    const lease = claimJob(h.db, "w1", h.timing)?.lease;
    if (!lease) throw new Error("not claimed");
    h.set("a", "state = 'slicing', stage = 'slicer', progress = 0.5, message = 'slicing'");
    h.set("d", "state = 'transferring', submit_started_at = NULL, cancel_requested_at = 7");
    expect(cancelRestoredJobs(h.db, h.timing)).toEqual(["a", "b", "c", "d"]);
    expect(states()).toEqual(["a:canceled", "b:canceled", "c:canceled", "d:canceled"]);
    expect(h.row("d")).toMatchObject({ cancel_requested_at: 7 });
    expect(h.row("a")).toMatchObject({
      lease_owner: null,
      lease_until: null,
      stage: null,
      progress: null,
      message: null,
    });
    expect(h.row("b")).toMatchObject({ cancel_requested_at: h.timing.now() });
    expect(tailEvents(h.db, "b", 0).at(-1)?.event).toMatchObject({ state: "canceled" });
    expect(claimJob(h.db, "w1", h.timing)).toBeNull();
  });

  test("leaves a job that reached the printer to resume or hold, and settled jobs alone", () => {
    h = queueHarness();
    h.enqueue("a");
    h.enqueue("b");
    h.enqueue("c");
    h.set("a", "state = 'transferring', submit_started_at = 1");
    h.set("b", "state = 'done'");
    h.set("c", "state = 'failed'");
    expect(cancelRestoredJobs(h.db, h.timing)).toEqual([]);
    expect(states()).toEqual(["a:transferring", "b:done", "c:failed"]);
    expect(tailEvents(h.db, "a", 0).map((e) => e.event.state)).not.toContain("canceled");
  });
});
