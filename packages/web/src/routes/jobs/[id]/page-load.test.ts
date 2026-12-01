import { describe, expect, test } from "bun:test";
import { load } from "./+page";

const ID = "4b8f7c1e-2d3a-4e5f-8a9b-0c1d2e3f4a5b";
const request = {
  generator: { id: "gridfinity", params: {} },
  printerId: "klipper-garage",
  profileId: "orca/klipper-pla-0.2",
};
const entry = (state: string) => ({ id: ID, state, request, createdAt: 1, updatedAt: 2 });
const view = (state: string) => ({ jobId: ID, state, createdAt: 1, printerId: "klipper-garage" });

let historyReads = 0;

function serving(history: unknown[], live: unknown): typeof fetch {
  const answers = [...history];
  historyReads = 0;
  return Object.assign(
    async (input: RequestInfo | URL) => {
      const path = new URL(String(input), "http://conveyor.test").pathname;
      if (path === `/api/jobs-history/${ID}`) {
        historyReads++;
        const next = answers.length > 1 ? answers.shift() : answers[0];
        if (typeof next === "number") return Response.json({ error: "boom" }, { status: next });
        return next ? Response.json(next) : new Response(null, { status: 404 });
      }
      if (path === `/api/jobs/${ID}`) return Response.json(live);
      return Response.json([]);
    },
    { preconnect: () => {} },
  );
}

async function run(fetchFn: typeof fetch) {
  const loaded = await Reflect.apply(load, undefined, [
    {
      params: { id: ID },
      fetch: fetchFn,
      parent: async () => ({ auth: { authEnabled: false, authenticated: false } }),
    },
  ]);
  const { job, view } = await loaded.page;
  return { job: job?.state ?? null, view: view?.state ?? null };
}

describe("a job page that loads while its job finishes", () => {
  test("shows the finished job when it settles between the history and live reads", async () => {
    expect(await run(serving([entry("printing"), entry("done")], view("done")))).toEqual({
      job: "done",
      view: null,
    });
  });

  test("keeps the live view while the job runs, reading its history once", async () => {
    expect(await run(serving([entry("printing")], view("printing")))).toEqual({
      job: null,
      view: "printing",
    });
    expect(historyReads).toBe(1);
  });

  test("keeps the settled live view when the history re-read fails", async () => {
    expect(await run(serving([entry("printing"), 500], view("done")))).toEqual({
      job: null,
      view: "done",
    });
    expect(historyReads).toBe(2);
  });

  test("keeps the settled live view when history never records the job", async () => {
    expect(await run(serving([], view("done")))).toEqual({ job: null, view: "done" });
  });
});
