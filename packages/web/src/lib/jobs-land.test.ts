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
const document$ = Object.getOwnPropertyDescriptor(globalThis, "document");

const pause = (ms: number) => new Promise((done) => setTimeout(done, ms));
const history = () => asked.filter((path) => path.startsWith("/api/jobs-history?"));

beforeEach(() => {
  asked = [];
  stuck = false;
  aborted = 0;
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
    const view = createJobsView(() => null, FAST);
    await view.load();
    asked = [];
    stuck = true;
    routes["/api/jobs/active"] = [];
    await view.poll();
    expect(get(view).live).toEqual([]);
    await view.poll();
    await view.poll();
    expect(history()).toHaveLength(1);
    await pause(FAST.deadline + 20);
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
