<script lang="ts">
  import { onMount, tick } from "svelte";
  import { announce } from "#lib/announce.js";
  import { shortcuts } from "#lib/app-shortcuts.js";
  import { POLL_MS } from "#lib/belt.js";
  import JobList from "#lib/components/JobList.svelte";
  import JobsState from "#lib/components/JobsState.svelte";
  import {
    canCancel,
    cancelRow,
    FILTERS,
    type Filter,
    groupRows,
    pillCount,
    type Row,
    retryRow,
  } from "#lib/jobs-list.js";
  import { createJobsView } from "#lib/jobs-view.js";
  import { singleKeyShortcuts } from "#lib/preferences.js";
  import { step } from "#lib/shortcuts.js";
  import { shortName } from "#lib/track.js";
  import Dialog from "#lib/ui/Dialog.svelte";
  import { afterNavigate } from "$app/navigation";
  import { page } from "$app/state";

  const view = createJobsView(() => page.url.searchParams.get("day"));
  let confirming = false;
  let chosen: string | undefined;
  let asking: Row | null = null;
  let root: HTMLElement;
  let waited = false;

  $: ({ filter, live, settled, counts, loaded, down, more, since, fetching } = $view);
  $: groups = groupRows(
    filter === "all" || filter === "live" ? live : [],
    filter === "live" ? [] : settled,
    new Date(),
  );
  $: rows = groups.flatMap((g) => g.rows);
  $: current = rows.find((row) => row.id === chosen) ?? rows[0];
  $: none = loaded && !down && !rows.length && filter === "all" && since === undefined;
  $: if (none) waited = true;

  async function choose(next: Filter) {
    [chosen, waited] = [undefined, false];
    await view.choose(next);
  }

  async function move(by: number) {
    const here = document.activeElement?.closest("li")?.querySelector<HTMLElement>("a[data-id]");
    const at = Math.max(
      0,
      rows.findIndex((row) => row.id === (here?.dataset.id ?? current?.id)),
    );
    chosen = rows[here ? step(at, by, rows.length) : at]?.id;
    await tick();
    root.querySelector<HTMLElement>(`[data-id="${CSS.escape(chosen ?? "")}"]`)?.focus();
  }

  async function retry(row: Row | undefined = current) {
    announce(...(await retryRow(row)));
    await view.refresh().catch(view.markDown);
  }

  async function reload() {
    await view.load();
    await tick();
    if (document.activeElement === document.body)
      root.querySelector<HTMLElement>(".pill[aria-pressed='true']")?.focus();
  }

  async function cancel(row: Row) {
    confirming = false;
    announce(...(await cancelRow(row)));
    await view.poll();
  }

  async function older() {
    const first = rows.length;
    await view.older();
    await tick();
    if (document.activeElement === document.body)
      root.querySelector<HTMLElement>(`[data-id="${CSS.escape(rows[first]?.id ?? "")}"]`)?.focus();
  }

  const ask = (row: Row | undefined) => {
    if (row && canCancel(row)) [asking, confirming] = [row, true];
    else void announce("Only a job on the belt can be canceled.", "polite");
  };
  afterNavigate(() => void choose(filter));

  onMount(() => {
    const timer = setInterval(view.poll, POLL_MS);
    const off = [
      shortcuts.register("j", () => move(1)),
      shortcuts.register("k", () => move(-1)),
      shortcuts.register("/", () =>
        root.querySelector<HTMLElement>(".pill[aria-pressed='true']")?.focus(),
      ),
      shortcuts.register("c", () => ask(current)),
      shortcuts.register("r", () => void retry()),
    ];
    return () => {
      clearInterval(timer);
      for (const unregister of off) unregister();
    };
  });
</script>

<svelte:head><title>Jobs · Conveyor</title></svelte:head>
<section class="jobs" bind:this={root}>
  <h1>Jobs</h1>
  {#if since !== undefined}<p class="today">Today only · <a href="/jobs">Show all jobs</a></p>{/if}
  {#if !none}
    <div class="pills" role="group" aria-label="Filter jobs">
      {#each FILTERS as f (f.id)}
        {@const n = down ? null : pillCount(f.id, live.length, counts)}
        <button type="button" class="pill" aria-pressed={filter === f.id} on:click={() => choose(f.id)}>{f.label}{#if n !== null}<span class="n">{n}</span>{/if}</button>
      {/each}
    </div>
  {/if}
  {#if !loaded}<JobsState kind="loading" {filter} />{:else if down}<JobsState kind="down" {filter} retry={reload} />{/if}
  {#if loaded && !down && !rows.length}<JobsState kind="empty" {filter} today={since !== undefined} />
  {:else if rows.length}
    <div class={waited ? "lands" : "enter"}><JobList {groups} selected={current?.id} pick={(id) => (chosen = id)} retry={(row) => void retry(row)} /></div>
    {#if more && filter !== "live"}<button class="btn older" type="button" aria-busy={fetching} on:click={older}>{fetching ? "Loading older jobs…" : "Show older jobs"}</button>{/if}
    {#if $singleKeyShortcuts}<p class="keys"><kbd>J</kbd> <kbd>K</kbd> move <kbd>↵</kbd> open <kbd>C</kbd> cancel <kbd>R</kbd> retry <kbd>/</kbd> filter</p>{/if}
  {/if}
</section>

<Dialog title={asking ? `Cancel ${shortName(asking.name)}?` : ""} bind:open={confirming}>
  <p>It stops where it is, and this can't be undone.</p>
  <svelte:fragment slot="actions">
    <button class="btn" type="button" on:click={() => (confirming = false)}>Keep it</button>
    <button class="btn danger" type="button" on:click={() => asking && cancel(asking)}>Cancel job</button>
  </svelte:fragment>
</Dialog>

<style>
  .jobs { display: grid; gap: var(--s3); }
  h1 { margin: 0; font: 800 var(--fs-title) / 1.1 var(--display); letter-spacing: -0.03em; }
  .pills { display: flex; flex-wrap: wrap; gap: var(--s2); }
  .pill { display: inline-flex; align-items: center; gap: var(--s2); padding: 0 var(--s4); border: 1.5px solid var(--line-2); border-radius: var(--r-pill); background: transparent; color: var(--ink); font: 600 var(--fs-body) var(--display); white-space: nowrap; cursor: pointer; }
  .pill[aria-pressed="true"] { border-color: var(--ink); background: var(--ink); color: var(--bg); }
  .n { font: 500 var(--fs-mono) var(--mono); }
  .older[aria-busy="true"] { cursor: progress; color: var(--muted); }
  .older { justify-self: start; min-height: var(--tap); padding: 0 var(--s4); font-size: var(--fs-body); text-decoration: none; }
  .keys, .today { margin: 0; color: var(--muted); font-size: var(--fs-chip); }
  @media (max-width: 759px) { .keys { display: none; } }
</style>
