import { afterEach, beforeEach, expect, test } from "bun:test";
import { DEFAULT_TIMING } from "@conveyor/shared/queue";
import { cleanup, db, enqueue, logs, setup, sql, start, until } from "../test/helpers/loop-harness";
import { eventPruner } from "./event-prune";

beforeEach(setup);
afterEach(cleanup);

const events = () =>
  db.query<{ n: number }, []>("SELECT count(*) AS n FROM job_events").get()?.n ?? 0;

test("prunes a backlog in batches, letting other writers in between them", async () => {
  for (const alias of ["a", "b", "c"]) {
    enqueue(alias);
    sql("UPDATE jobs SET state = 'done', updated_at = 1 WHERE id = ?", alias);
  }
  expect(events()).toBe(3);
  start({}, { pruneBatch: 1, prunePauseMs: 1 });
  expect(events()).toBe(2);
  await until(() => events() === 0);
  await until(() => logs.includes("pruned 3 events of long-settled jobs"));
});

test("a stop ends the sweep after its batch", async () => {
  for (const alias of ["a", "b", "c"]) {
    enqueue(alias);
    sql("UPDATE jobs SET state = 'done', updated_at = 1 WHERE id = ?", alias);
  }
  const { worker } = start({}, { pruneBatch: 1, prunePauseMs: 20 });
  await worker.stop();
  await until(() => logs.includes("pruned 1 events of long-settled jobs"));
  expect(events()).toBe(2);
});

test("a second sweep while one is running does nothing", async () => {
  for (const alias of ["a", "b", "c"]) {
    enqueue(alias);
    sql("UPDATE jobs SET state = 'done', updated_at = 1 WHERE id = ?", alias);
  }
  const said: string[] = [];
  const prune = eventPruner({
    db,
    timing: DEFAULT_TIMING,
    log: (line) => said.push(line),
    stopping: () => false,
    batch: 1,
    pauseMs: 5,
  });
  await Promise.all([prune(), prune()]);
  expect(said).toEqual(["pruned 3 events of long-settled jobs"]);
  expect(events()).toBe(0);
});
