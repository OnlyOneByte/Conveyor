import { expect, test } from "bun:test";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterClosing, type Closable } from "./close-app.ts";

const app = (close: () => PromiseLike<unknown>) => {
  const seen = { dropped: 0 };
  const closable: Closable = { server: { closeAllConnections: () => void seen.dropped++ }, close };
  return { closable, seen };
};

const folder = () => mkdtempSync(join(tmpdir(), "conveyor-close-app-"));
const remove = (dir: string) => () => rmSync(dir, { recursive: true, force: true });
const failure = (pending: Promise<unknown>) =>
  pending.then(
    () => "resolved",
    (error: unknown) => (error instanceof Error ? error.message : String(error)),
  );

test("a close that stalls is bounded, and the teardown still removes its folder", async () => {
  const dir = folder();
  const { closable, seen } = app(() => new Promise(() => {}));
  expect(await failure(afterClosing(closable, remove(dir), 50))).toBe(
    "close() didn't finish within 50 ms",
  );
  expect([existsSync(dir), seen.dropped]).toEqual([false, 1]);
}, 2_000);

test("a close that rejects still removes the folder, and the rejection is kept", async () => {
  const dir = folder();
  const { closable } = app(() => Promise.reject(new Error("socket still busy")));
  expect(await failure(afterClosing(closable, remove(dir), 50))).toBe("socket still busy");
  expect(existsSync(dir)).toBe(false);
});

test("a close that finishes drops the open connections first, then the folder goes", async () => {
  const dir = folder();
  const order: string[] = [];
  const closable: Closable = {
    server: { closeAllConnections: () => void order.push("drop") },
    close: async () => void order.push("close"),
  };
  await afterClosing(closable, () => {
    order.push("cleanup");
    rmSync(dir, { recursive: true, force: true });
  });
  expect([order, existsSync(dir)]).toEqual([["drop", "close", "cleanup"], false]);
});

test("a close that stalls and a cleanup that throws are both reported", async () => {
  const { closable } = app(() => new Promise(() => {}));
  const error = await afterClosing(
    closable,
    () => {
      throw new Error("folder is busy");
    },
    50,
  ).then(
    () => undefined,
    (thrown: unknown) => thrown,
  );
  expect(error).toBeInstanceOf(AggregateError);
  const messages = error instanceof AggregateError ? error.errors.map((e) => String(e)) : [];
  expect(messages).toEqual(["Error: close() didn't finish within 50 ms", "Error: folder is busy"]);
});

test("with no app to close, the teardown only cleans up", async () => {
  const dir = folder();
  await afterClosing(undefined, remove(dir));
  expect(existsSync(dir)).toBe(false);
});
