import { describe, expect, spyOn, test } from "bun:test";
import { fetchActiveJobs, fetchJobSnapshot } from "./api";
import { createBelt, createTicker, type Feed } from "./belt";
import { createEnds, type EndsFeed, http } from "./belt-ends";

const flush = async () => {
  for (let i = 0; i < 10; i++) await Promise.resolve();
};

const hangs = <T>(signal?: AbortSignal) =>
  new Promise<T>((_, refuse) => signal?.addEventListener("abort", () => refuse(signal.reason)));

function deadlines() {
  const made: AbortController[] = [];
  const deadline = () => {
    const controller = new AbortController();
    made.push(controller);
    return controller.signal;
  };
  return { made, deadline };
}

function endsFeed(finished: EndsFeed["finished"]): EndsFeed {
  return {
    finished,
    needsYou: async () => [],
    entry: async () => null,
    submit: async () => ({}),
    retry: async () => ({ ok: true, jobId: "r1" }),
    dismiss: async () => ({}),
    cancel: async () => ({}),
    catalog: async () => ({ printers: [], profiles: [], generators: [] }),
  };
}

describe("the belt's requests give up", () => {
  test("a hung poll is cut off at its deadline, and the next tick polls again", async () => {
    let asked = 0;
    const feed: Feed = {
      active: (signal) => {
        asked++;
        return hangs(signal);
      },
      final: async () => null,
      socket: () => ({ onmessage: null, onclose: null, close: () => {} }),
      catalog: async () => ({ printers: [], profiles: [], generators: [] }),
      clock: () => "12:00",
    };
    const { made, deadline } = deadlines();
    const belt = createBelt(
      feed,
      () => {},
      () => {},
      deadline,
    );
    const tick = createTicker({ poll: belt.poll, covered: belt.covered }, () => true);
    tick();
    tick();
    expect(asked).toBe(1);
    made[0]?.abort();
    await flush();
    tick();
    expect(asked).toBe(2);
  });

  test("a hung read of how a job ended is cut off at its deadline", async () => {
    let live = [{ jobId: "j1", state: "queued" as const, at: 1 }];
    const feed: Feed = {
      active: async () => live,
      final: (_, signal) => hangs(signal),
      socket: () => ({ onmessage: null, onclose: null, close: () => {} }),
      catalog: async () => ({ printers: [], profiles: [], generators: [] }),
      clock: () => "12:00",
    };
    const { made, deadline } = deadlines();
    const belt = createBelt(
      feed,
      () => {},
      () => {},
      deadline,
    );
    await belt.poll();
    live = [];
    let settled = false;
    void belt.poll().then(() => {
      settled = true;
    });
    await flush();
    for (const controller of made) controller.abort();
    await flush();
    expect(settled).toBe(true);
  });

  test("a hung count refresh is cut off at its deadline and reports it didn't refresh", async () => {
    const { made, deadline } = deadlines();
    const shown: number[] = [];
    const ends = createEnds(
      endsFeed((_, signal) => hangs(signal)),
      { show: (n) => shown.push(n), toast: () => {}, say: () => {}, pick: () => {} },
      { deadline },
    );
    let answered: boolean | undefined;
    void ends.refresh().then((ok) => {
      answered = ok;
    });
    made[0]?.abort();
    await flush();
    expect([answered, shown]).toEqual([false, []]);
  });

  test("each belt request hands its signal to fetch", async () => {
    const seen: (AbortSignal | null | undefined)[] = [];
    const answer = async (_: string | URL | Request, init?: RequestInit) => {
      seen.push(init?.signal);
      return Response.json({ done: 0 });
    };
    const fake = spyOn(globalThis, "fetch").mockImplementation(
      Object.assign(answer, { preconnect: fetch.preconnect }),
    );
    const signal = new AbortController().signal;
    try {
      await fetchActiveJobs(signal);
      await fetchJobSnapshot("j1", signal);
      await http.finished(0, signal);
      await http.needsYou(signal);
    } finally {
      fake.mockRestore();
    }
    expect(seen).toEqual([signal, signal, signal, signal]);
  });
});

describe("count refreshes that overlap", () => {
  test("an older answer that lands after a newer one is dropped", async () => {
    const answers: ((n: number) => void)[] = [];
    const shown: number[] = [];
    const ends = createEnds(
      endsFeed(() => new Promise<number>((done) => answers.push(done))),
      { show: (n) => shown.push(n), toast: () => {}, say: () => {}, pick: () => {} },
    );
    const older = ends.refresh();
    const newer = ends.refresh();
    answers[1]?.(2);
    expect(await newer).toBe(true);
    answers[0]?.(1);
    expect(await older).toBe(false);
    expect(shown).toEqual([2]);
  });
});
