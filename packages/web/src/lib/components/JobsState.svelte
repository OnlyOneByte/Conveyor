<script lang="ts">
  import { onMount } from "svelte";
  import { announce } from "#lib/announce.js";
  import { EMPTY, type Filter } from "#lib/jobs-list.js";
  import Skeleton from "#lib/ui/Skeleton.svelte";
  import StateCard from "./StateCard.svelte";

  export let kind: "loading" | "down" | "empty";
  export let filter: Filter;
  export let retry: () => Promise<void> = async () => {};
  let busy = false;
  async function again() {
    if (busy) return;
    busy = true;
    await retry();
    busy = false;
  }
  export let today = false;
  function watch(node: HTMLElement) {
    const seen = new IntersectionObserver(([entry]) =>
      node.classList.toggle("off", !entry?.isIntersecting),
    );
    seen.observe(node);
    return { destroy: () => seen.disconnect() };
  }
  onMount(() => {
    if (kind === "loading") void announce("Loading jobs…");
    else if (kind === "down")
      void announce("Can't reach Conveyor. The job list didn't load", "assertive");
  });
</script>

{#if kind === "loading"}
  <Skeleton count={3} label="Loading jobs" spoken={false} />
{:else if kind === "down"}
  <StateCard tone="err" title="Can't reach Conveyor">
    <p>The job list didn't load. Check that Conveyor is running, then try again.</p>
    <button class="btn primary" type="button" aria-busy={busy} on:click={again}>
      {busy ? "Trying again…" : "Try again"}
    </button>
  </StateCard>
{:else}
  <StateCard title={today ? "Nothing finished today" : EMPTY[filter]}>
    <svelte:fragment slot="art">
      {#if filter === "all" && !today}
        <div class="idle" aria-hidden="true" use:watch><i class="bin"></i><i class="rail"><i class="treads"></i></i></div>
      {/if}
    </svelte:fragment>
    {#if filter === "all" && !today}
      <p>Jobs show up here as soon as you print one.</p>
      <a class="btn primary" href="/">Make something</a>
    {/if}
  </StateCard>
{/if}

<style>
  .idle { position: relative; width: min(100%, 320px); height: 52px; }
  .rail {
    position: absolute; inset: auto 0 0; height: 18px; overflow: hidden;
    border-radius: var(--r-pill); background: var(--belt);
  }
  .treads {
    position: absolute; inset: 0 0 0 -26px;
    background: repeating-linear-gradient(90deg, var(--tread) 0 3px, transparent 3px 26px);
    animation: creep calc(var(--t-tread) * 4) linear infinite;
  }
  .off .treads { animation-play-state: paused; }
  .bin {
    position: absolute; bottom: 16px; left: 50%; width: 48px; height: 30px; translate: -50% 0;
    border: 2px solid var(--accent); border-top-width: 5px;
    border-radius: var(--r-inner) var(--r-inner) var(--r-tiny) var(--r-tiny); background: var(--paper);
  }
  :global([data-theme="dark"]) .rail { box-shadow: 0 0 0 1px var(--faint); }
  @keyframes creep { to { transform: translateX(26px); } }
  @media (prefers-reduced-motion: reduce) { .treads { animation: none; } }
</style>
