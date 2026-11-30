import type { Database } from "bun:sqlite";
import { appendEvent } from "./event-log.js";
import {
  CLEAR_PROGRESS,
  DEFAULT_TIMING,
  inImmediate,
  type QueueTiming,
  RELEASED_LEASE,
} from "./lease.js";

export function cancelRestoredJobs(db: Database, timing: QueueTiming = DEFAULT_TIMING): string[] {
  return inImmediate(db, timing.now, (at) => {
    const ids = db
      .query<{ id: string }, []>(
        `SELECT id FROM jobs
          WHERE state NOT IN ('done', 'failed', 'canceled') AND submit_started_at IS NULL
          ORDER BY created_at, rowid`,
      )
      .all()
      .map((row) => row.id);
    const cancel = db.query(
      `UPDATE jobs SET state = 'canceled', cancel_requested_at = COALESCE(cancel_requested_at, ?),
         ${CLEAR_PROGRESS}, ${RELEASED_LEASE}, updated_at = ? WHERE id = ?`,
    );
    for (const id of ids) {
      cancel.run(at, at, id);
      appendEvent(db, { jobId: id, state: "canceled", at });
    }
    return ids;
  });
}
