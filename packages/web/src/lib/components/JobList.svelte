<script lang="ts">
  import type { Group, Row } from "#lib/jobs-list.js";
  import { rowKey } from "#lib/shortcuts.js";
  import JobRow from "./JobRow.svelte";

  export let groups: Group[];
  export let selected: string | undefined;
  export let pick: (id: string) => void;
  export let retry: ((row: Row) => void) | null = null;

  let list: HTMLElement;

  const focus = (event: FocusEvent) => {
    const id = event.target instanceof HTMLElement ? event.target.dataset.id : undefined;
    if (id !== undefined) pick(id);
  };

  const move = (event: KeyboardEvent) => {
    if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    const rows = [...list.querySelectorAll<HTMLElement>("[data-id]")];
    const at = rows.findIndex((row) => row === document.activeElement);
    const to = at < 0 ? null : rowKey(event.key, at, rows.length);
    if (to === null) return;
    event.preventDefault();
    rows[to]?.focus();
  };
</script>

<div class="list" role="presentation" bind:this={list} on:focusin={focus} on:keydown={move}>
  {#each groups as g (g.title)}
    <h2>{g.title} · {g.rows.length}</h2>
    <ul aria-label={g.title}>{#each g.rows as row (row.id)}<JobRow {row} selected={row.id === selected} {retry} />{/each}</ul>
  {/each}
</div>

<style>
  .list { border: 1px solid var(--line); border-radius: var(--r-card); background: var(--paper); overflow: hidden; }
  h2 { margin: 0; padding: var(--s3) var(--s4) var(--s1-5); border-top: 1px solid var(--line); background: var(--bg); color: var(--muted); font: 700 var(--fs-label) / 1 var(--display); letter-spacing: 0.08em; text-transform: uppercase; }
  h2:first-child { border-top: 0; }
  ul { margin: 0; padding: 0; list-style: none; }
</style>
