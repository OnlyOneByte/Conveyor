import type { Database } from "bun:sqlite";
import {
  EVENT_RETENTION_MS,
  PRUNE_BATCH,
  pruneEvents,
  type QueueTiming,
} from "@conveyor/shared/queue";

export const PRUNE_PAUSE_MS = 100;

export interface EventPruneOptions {
  db: Database;
  timing: QueueTiming;
  log: (line: string) => void;
  stopping: () => boolean;
  retentionMs?: number;
  batch?: number;
  pauseMs?: number;
}

export function eventPruner(o: EventPruneOptions): () => Promise<void> {
  const batch = o.batch ?? PRUNE_BATCH;
  let pruning = false;
  return async () => {
    if (pruning) return;
    pruning = true;
    let pruned = 0;
    try {
      while (!o.stopping()) {
        const n = pruneEvents(o.db, o.timing, o.retentionMs ?? EVENT_RETENTION_MS, batch);
        pruned += n;
        if (n < batch) break;
        await Bun.sleep(o.pauseMs ?? PRUNE_PAUSE_MS);
      }
    } catch (err) {
      o.log(`event prune failed: ${String(err)}`);
    } finally {
      pruning = false;
      if (pruned > 0) o.log(`pruned ${pruned} events of long-settled jobs`);
    }
  };
}
