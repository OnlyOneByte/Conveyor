import { afterEach, beforeEach, describe, expect, spyOn, test } from "bun:test";
import type { JobView } from "@conveyor/shared";
import { get } from "svelte/store";
import { at, catalog, entry, request } from "../../test/helpers/belt-ends";
import { createJobsView } from "./jobs-view";
import { rowWords } from "./row-words";

const live = (jobId: string): JobView => ({
  jobId,
  state: "printing",
  at: at(10),
  ...request,
  createdAt: at(10),
});

const FAST = { wait: 20, deadline: 60 };
let routes: Record<string, unknown>;
let stuck = false;
let asked: string[];
let fetchSpy: ReturnType<typeof spyOn>;
let aborted = 0;
let holding = false;
let holds: (() => void)[] = [];
const document$ = Object.getOwnPropertyDescriptor(globalThis, "document");

const pause = (ms: number) => new Promise((done) => setTimeout(done, ms));
const history = () => asked.filter((path) => path.startsWith("/api/jobs-history?"));

beforeEach(() => {
  asked = [];
  stuck = false;
  aborted = 0;
  holding = false;
  holds = [];
  routes = {
    "/api/catalog/printers": catalog.printers,
    "/api/generators": catalog.generators,
    "/api/jobs/active": [live("p1")],
    "/api/jobs-history/counts": { done: 1, failed: 0, canceled: 0 },
    "/api/jobs-history?": [entry("d1", "done", at(9))],
  };
  const fake = async (input: string | URL | Request, init?: RequestInit) => {
    const path = String(input);
    asked.push(path);
    if (holding && path.includes("before=")) await new Promise<void>((go) => holds.push(go));
    if (stuck && path.startsWith("/api/jobs-history?")) {
      await new Promise((_, fail) =>
        init?.signal?.addEventListener("abort", () => {
          aborted += 1;
          fail(init.signal?.reason);
        }),
      );
    }
    const key = Object.keys(routes)
      .filter((prefix) => path.startsWith(prefix))
      .sort((a, b) => b.length - a.length)[0];
    return Response.json(key === undefined ? null : routes[key]);
  };
  fetchSpy = spyOn(globalThis, "fetch").mockImplementation(
    Object.assign(fake, { preconnect: fetch.preconnect }),
  );
  Object.defineProperty(globalThis, "document", {
    configurable: true,
    writable: true,
    value: { visibilityState: "visible" },
  });
});

afterEach(() => {
  fetchSpy.mockRestore();
  if (document$) Object.defineProperty(globalThis, "document", document$);
  else Reflect.deleteProperty(globalThis, "document");
});

const landed = (view: ReturnType<typeof createJobsView>) =>
  get(view)
    .settled.filter((row) => row.landed)
    .map((row) => row.id);

describe("a job finishing while the Jobs list is open", () => {
  test("only a job that left the belt while watched lands; a reload lands nothing", async () => {
    const view = createJobsView(() => null, FAST);
    await view.load();
    expect(landed(view)).toEqual([]);
    routes["/api/jobs/active"] = [];
    routes["/api/jobs-history?"] = [entry("p1", "done", at(11)), entry("d1", "done", at(9))];
    await view.poll();
    expect(landed(view)).toEqual(["p1"]);
    expect(get(view).live).toEqual([]);
    await view.load();
    expect(landed(view)).toEqual([]);
  });

  test("a history that never answers neither freezes the live list nor piles up", async () => {
    const view = createJobsView(() => null, { wait: 20, deadline: 1000 });
    await view.load();
    asked = [];
    stuck = true;
    routes["/api/jobs/active"] = [];
    await view.poll();
    expect(get(view).live).toEqual([]);
    await view.poll();
    await view.poll();
    expect(history()).toHaveLength(1);
    while (!aborted) await pause(10);
    expect(aborted).toBe(1);
    expect(get(view).down).toBe(true);
    stuck = false;
    routes["/api/jobs-history?"] = [entry("p1", "done", at(11)), entry("d1", "done", at(9))];
    await view.poll();
    expect(history()).toHaveLength(2);
    expect(landed(view)).toEqual(["p1"]);
  });

  test("once a job has landed, later polls stop asking for history", async () => {
    const view = createJobsView(() => null, FAST);
    await view.load();
    asked = [];
    routes["/api/jobs/active"] = [];
    routes["/api/jobs-history?"] = [entry("p1", "done", at(11)), entry("d1", "done", at(9))];
    await view.poll();
    expect(history()).toHaveLength(1);
    await view.poll();
    await view.poll();
    expect(history()).toHaveLength(1);
    expect(landed(view)).toEqual(["p1"]);
  });
});

describe("row wording that failed to load", () => {
  test("is fetched again on the next poll, and a failed row gets its why back", async () => {
    const error = { stage: "transport", reason: "Unable to connect" };
    routes["/api/jobs-history?"] = [{ ...entry("f1", "failed", at(8)), error }];
    const loads = [undefined, rowWords];
    const view = createJobsView(
      () => null,
      FAST,
      async () => loads.shift(),
    );
    await view.load();
    expect(get(view).settled[0]?.why).toBeUndefined();
    await view.poll();
    expect(loads).toEqual([]);
    expect(get(view).settled[0]?.why).toStartWith("Conveyor couldn't reach the printer.");
    asked = [];
    await view.poll();
    expect(history()).toEqual([]);
  });

  test("polls that overlap a failing download start one retry and one history refresh", async () => {
    const error = { stage: "transport", reason: "Unable to connect" };
    routes["/api/jobs-history?"] = [{ ...entry("f1", "failed", at(8)), error }];
    let calls = 0;
    const slow = async () => {
      calls += 1;
      await pause(100);
      return calls === 1 ? undefined : rowWords;
    };
    const view = createJobsView(() => null, { wait: 20, deadline: 500 }, slow);
    const polls = [view.load(), view.poll()];
    await pause(30);
    polls.push(view.poll());
    await pause(30);
    polls.push(view.poll());
    await Promise.all(polls);
    expect([calls, history().length]).toEqual([2, 2]);
    expect(get(view).settled[0]?.why).toStartWith("Conveyor couldn't reach the printer.");
  });

  test("a download that never answers times out, so the list and Show older jobs still load", async () => {
    routes["/api/jobs-history?"] = [entry("d1", "done", at(9))];
    const hang = () => new Promise<undefined>(() => {});
    const view = createJobsView(() => null, FAST, hang);
    await view.load();
    expect(get(view).settled.map((row) => row.id)).toEqual(["d1"]);
    routes["/api/jobs-history?"] = [entry("d0", "done", at(8))];
    await view.older();
    expect(get(view).settled.map((row) => row.id)).toEqual(["d1", "d0"]);
  });
});

describe("Show older jobs", () => {
  const olderAsked = () => history().filter((path) => path.includes("before="));

  test("a second click while a page loads sends no second request", async () => {
    const view = createJobsView(() => null, FAST);
    await view.load();
    stuck = true;
    const first = view.older();
    const second = view.older();
    expect(get(view).fetching).toBe(true);
    await Promise.all([first, second]);
    expect([olderAsked().length, aborted]).toEqual([1, 1]);
  });

  test("a page that never answers gives up at the deadline and ends the busy state", async () => {
    const view = createJobsView(() => null, FAST);
    await view.load();
    stuck = true;
    await view.older();
    expect([get(view).fetching, aborted]).toEqual([false, 1]);
    stuck = false;
    routes["/api/jobs-history?"] = [entry("d0", "done", at(8))];
    await view.older();
    expect(get(view).settled.map((row) => row.id)).toContain("d0");
  });

  test("a filter change clears the busy state, and the old page lands nowhere", async () => {
    const view = createJobsView(() => null, FAST);
    await view.load();
    stuck = true;
    const pending = view.older();
    stuck = false;
    await view.choose("failed");
    expect(get(view).fetching).toBe(false);
    await pending;
    expect(get(view).fetching).toBe(false);
    expect(get(view).filter).toBe("failed");
  });

  test("an old filter's page that answers late lands nowhere and leaves the new filter busy", async () => {
    const view = createJobsView(() => null, { wait: 20, deadline: 5000 });
    await view.load();
    routes["/api/jobs-history?limit=50&before="] = [entry("stale", "done", at(7))];
    holding = true;
    const old = view.older();
    await view.choose("failed");
    const current = view.older();
    expect([get(view).fetching, holds.length]).toEqual([true, 2]);
    holds[0]?.();
    await old;
    expect(get(view).settled.map((row) => row.id)).not.toContain("stale");
    expect(get(view).fetching).toBe(true);
    const sent = olderAsked().length;
    await view.older();
    expect(olderAsked().length).toBe(sent);
    holds[1]?.();
    await current;
    expect(get(view).fetching).toBe(false);
  });
});
