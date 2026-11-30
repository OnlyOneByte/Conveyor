<script lang="ts">
  import StateCard from "./StateCard.svelte";

  export let none: boolean;
  export let add: (() => unknown) | null = null;
  export let button: HTMLButtonElement | null = null;
  let opening = false;

  async function take(run: () => unknown) {
    if (opening) return;
    opening = true;
    await run();
    opening = false;
  }
</script>

{#if none}
  <StateCard level={add ? "h2" : "h3"} title="Add your first printer">
    <svelte:fragment slot="art">
      {#if add}
        <svg class="art" viewBox="0 0 120 88" aria-hidden="true">
          <rect x="8" y="4" width="104" height="80" rx="8" />
          <path d="M8 22h104M24 66h72M34 66v18M86 66v18" />
          <rect class="head" x="50" y="16" width="20" height="14" rx="3" />
          <path class="head" d="M60 30v8" />
        </svg>
      {/if}
    </svelte:fragment>
    <p>Conveyor sends each job to a printer you add. It needs a name and the printer's address.</p>
    {#if add}
      <button
        class="btn primary" type="button" bind:this={button} aria-busy={opening}
        on:click={() => add && take(add)}
      >
        {opening ? "Opening…" : "Add a printer"}
      </button>
    {:else}<a class="btn primary" href="/printers?add">Add a printer</a>{/if}
  </StateCard>
{:else}
  <p class="note">No printer can print this yet. Add one on <a href="/printers">Printers</a>.</p>
{/if}

<style>
  .note { margin: 0; color: var(--muted); }
  .art {
    width: 120px; height: 88px; fill: none; stroke: var(--line-2); stroke-width: 2;
    stroke-linecap: round; stroke-linejoin: round;
  }
  .head { stroke: var(--accent); }
</style>
