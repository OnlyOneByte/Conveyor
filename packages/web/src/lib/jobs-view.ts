import { get, writable } from "svelte/store";
import { announce } from "./announce";
import { fetchActiveJobs } from "./api";
import { within } from "./belt";
import { midnight } from "./belt-ends";
import { type Catalog, loadCatalog } from "./catalog";
import {
  type Counts,
  type Filter,
  fetchCounts,
  fetchPage,
  latest,
  liveRow,
  mergeSettled,
  PAGE,
  type Row,
  settledRow,
} from "./jobs-list";
import type { RowWords } from "./row-words";

export interface JobsView {
  filter: Filter;
  live: Row[];
  settled: Row[];
  counts: Counts | null;
  catalog: Catalog | null;
  loaded: boolean;
  down: boolean;
  more: boolean;
  fetching: boolean;
  since: number | undefined;
}

const start: JobsView = {
  filter: "all",
  live: [],
  settled: [],
  counts: null,
  catalog: null,
  loaded: false,
  down: false,
  more: false,
  fetching: false,
  since: undefined,
};

const TIMING = { wait: 1500, deadline: 10_000 };
const loadWords = (): Promise<RowWords | undefined> =>
  import("./row-words").then(
    (m) => m.rowWords,
    () => undefined,
  );

export function createJobsView(day: () => string | null, timing = TIMING, wording = loadWords) {
  const view = writable<JobsView>(start);
  const set = (patch: Partial<JobsView>) => view.update((now) => ({ ...now, ...patch }));
  const req = latest();
  const markDown = () => set({ down: true });
  const fetchWords = () =>
    within(wording(), AbortSignal.timeout(timing.deadline)).catch(() => undefined);
  let words = fetchWords();
  let rewording: Promise<void> | null = null;

  function reword() {
    rewording ??= (async () => {
      if (await words) return;
      words = fetchWords();
      if (await words) await refresh().catch(markDown);
    })().finally(() => {
      rewording = null;
    });
    return rewording;
  }

  async function refresh(at = req.now(), signal?: AbortSignal) {
    const { filter, since, counts } = get(view);
    const got = await req.keep(
      at,
      Promise.all([
        fetchPage(filter, undefined, since, fetch, signal),
        fetchCounts(since, fetch, signal).catch(() => counts),
        words,
      ]),
    );
    if (!got) return;
    const [first, total, said] = got.value;
    const { catalog, loaded, settled } = get(view);
    const fresh = first.map((entry) => settledRow(entry, catalog, Date.now(), said));
    set({
      settled: loaded ? mergeSettled(settled, fresh) : fresh,
      ...(loaded ? {} : { more: first.length === PAGE }),
      counts: total,
    });
  }

  const pending = new Set<string>();
  let landing: Promise<void> | null = null;

  function land() {
    const ids = new Set(pending);
    const signal = AbortSignal.timeout(timing.deadline);
    landing = within(refresh(undefined, signal), signal)
      .then(() => {
        for (const id of ids) pending.delete(id);
        const { settled, live } = get(view);
        set({
          settled: settled.map((row) => (ids.has(row.id) ? { ...row, landed: true } : row)),
          live: live.filter((row) => !ids.has(row.id)),
        });
      }, markDown)
      .finally(() => {
        landing = null;
      });
    return landing;
  }

  async function poll() {
    const views =
      document.visibilityState === "visible" ? await fetchActiveJobs().catch(() => null) : null;
    if (!views) return;
    const { live, catalog } = get(view);
    const next = views.map((v) => liveRow(v, catalog, Date.now()));
    for (const { id } of live) if (!next.some((row) => row.id === id)) pending.add(id);
    if (pending.size) {
      const wait = new Promise((done) => setTimeout(done, timing.wait));
      await Promise.race([landing ?? land(), wait]);
    }
    set({ live: next });
    await reword();
  }

  async function load() {
    const at = req.start();
    set({ since: day() === "today" ? midnight(new Date()) : undefined });
    set({ catalog: await loadCatalog().catch(() => null) });
    const [views, history] = await Promise.allSettled([fetchActiveJobs(), refresh(at)]);
    if (at !== req.now()) return;
    const { catalog } = get(view);
    set({
      down: history.status === "rejected" || views.status === "rejected",
      live:
        views.status === "fulfilled" ? views.value.map((v) => liveRow(v, catalog, Date.now())) : [],
      loaded: true,
    });
  }

  async function choose(filter: Filter) {
    set({ filter, loaded: false, settled: [], fetching: false });
    await load();
  }

  async function older() {
    const { filter, settled, since, fetching } = get(view);
    if (fetching) return;
    set({ fetching: true });
    const at = req.now();
    const signal = AbortSignal.timeout(timing.deadline);
    const got = await req.keep(
      at,
      within(fetchPage(filter, settled.at(-1), since, fetch, signal), signal).catch(() => null),
    );
    const next = got?.value;
    const said = got && next ? await words : undefined;
    if (at === req.now()) set({ fetching: false });
    if (!got) return;
    if (!next) return void announce("Couldn't load older jobs. Try again.", "assertive");
    const { catalog } = get(view);
    set({
      settled: mergeSettled(
        get(view).settled,
        next.map((entry) => settledRow(entry, catalog, Date.now(), said)),
      ),
      more: next.length === PAGE,
    });
    void announce(next.length ? `Showing ${next.length} older jobs.` : "There are no older jobs.");
  }

  return { subscribe: view.subscribe, refresh, poll, load, choose, older, markDown };
}
