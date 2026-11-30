import { describe, expect, spyOn, test } from "bun:test";
import { createBelt, createTicker, type Feed, type Status, within } from "./belt";
import { createEnds } from "./belt-ends";
import type { News } from "./belt-news";
import { loadCatalog } from "./catalog";

const flush = async () => {
  for (let i = 0; i < 10; i++) await Promise.resolve();
};

function deadlines() {
  const made: AbortController[] = [];
  const deadline = () => {
    const controller = new AbortController();
    made.push(controller);
    return controller.signal;
  };
  const expire = () => {
    for (const controller of made.splice(0)) controller.abort();
  };
  const abort = (signal?: AbortSignal) => made.find((c) => c.signal === signal)?.abort();
  return { deadline, expire, abort };
}

const quiet = { onmessage: null, onclose: null, close: () => {} };

describe("the belt's catalog and end reads", () => {
  test("a catalog that never answers doesn't stop the polls", async () => {
    let asked = 0;
    const feed: Feed = {
      active: async () => {
        asked++;
        return [];
      },
      final: async () => null,
      socket: () => quiet,
      catalog: () => new Promise(() => {}),
      clock: () => "12:00",
    };
    const { deadline, expire } = deadlines();
    const belt = createBelt(
      feed,
      () => {},
      () => {},
      deadline,
    );
    const tick = createTicker({ poll: belt.poll, covered: belt.covered }, () => true);
    for (let i = 0; i < 6; i++) {
      tick();
      await flush();
      expire();
      await flush();
    }
    expect(asked).toBe(6);
  });

  test("a job's end read gets its own deadline, not what the active read left", async () => {
    let live: Status[] = [{ jobId: "j1", state: "printing" }];
    const reads: AbortSignal[] = [];
    let answer: (event: Status) => void = () => {};
    const feed: Feed = {
      active: async (signal) => {
        reads.push(signal);
        return live;
      },
      final: (_, signal) =>
        new Promise((done, refuse) => {
          answer = done;
          signal.addEventListener("abort", () => refuse(signal.reason));
        }),
      socket: () => quiet,
      catalog: async () => ({ printers: [], generators: [] }),
      clock: () => "12:00",
    };
    const told: News[] = [];
    const { deadline, abort } = deadlines();
    const belt = createBelt(
      feed,
      () => {},
      (news) => told.push(...news),
      deadline,
    );
    await belt.poll();
    live = [];
    const second = belt.poll();
    await flush();
    abort(reads[1]);
    answer({ jobId: "j1", state: "done" });
    await second;
    expect(told.map((n) => n.text)).toEqual([expect.stringContaining("finished")]);
  });
});

describe("the count refresh's catalog read", () => {
  test("a catalog that never answers still lets the counts show at its deadline", async () => {
    const { deadline, expire } = deadlines();
    const shown: number[] = [];
    const ends = createEnds(
      {
        finished: async () => 3,
        needsYou: async () => [],
        entry: async () => null,
        submit: async () => ({}),
        retry: async () => ({ ok: true, jobId: "r1" }),
        dismiss: async () => ({}),
        cancel: async () => ({}),
        catalog: () => new Promise(() => {}),
      },
      { show: (n) => shown.push(n), toast: () => {}, say: () => {}, pick: () => {} },
      { deadline },
    );
    const refreshed = ends.refresh();
    await flush();
    expire();
    const done = await Promise.race([refreshed, Bun.sleep(1000).then(() => "still waiting")]);
    expect([done, shown]).toEqual([true, [3]]);
  });
});

describe("within", () => {
  test("refuses at once when its deadline has already passed", async () => {
    const passed = AbortSignal.abort();
    const verdict = await Promise.race([
      within(new Promise(() => {}), passed).catch(() => "refused"),
      Bun.sleep(1000).then(() => "still waiting"),
    ]);
    expect(verdict).toBe("refused");
  });
});

describe("the shared catalog's deadline", () => {
  test("a hung load is given up at its deadline and isn't cached", async () => {
    const hung = spyOn(globalThis, "fetch").mockImplementation(
      Object.assign(() => new Promise<Response>(() => {}), { preconnect: fetch.preconnect }),
    );
    const t = 2e12;
    const controller = new AbortController();
    let refused = false;
    void loadCatalog(t, () => controller.signal).catch(() => {
      refused = true;
    });
    controller.abort();
    await flush();
    hung.mockRestore();
    const fetched = spyOn(globalThis, "fetch").mockImplementation(
      Object.assign(async () => Response.json([]), { preconnect: fetch.preconnect }),
    );
    try {
      const next = await Promise.race([
        loadCatalog(t + 1).then(() => "loaded"),
        Bun.sleep(1000).then(() => "still the hung load"),
      ]);
      expect([refused, next, fetched.mock.calls.length]).toEqual([true, "loaded", 2]);
    } finally {
      fetched.mockRestore();
    }
  });
});
