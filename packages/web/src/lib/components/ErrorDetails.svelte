<script lang="ts">
  import { tabIfScrolls } from "#lib/ui/behaviour.js";

  export let detail: string | null = null;
  export let label = "Details";
</script>

{#if detail}
  <details class="why">
    <summary>{label}</summary>
    <pre use:tabIfScrolls>{detail}</pre>
  </details>
{/if}

<style>
  .why { margin: var(--s2) 0 0; color: var(--ink); font-weight: 400; }
  summary { padding: var(--s1-5) 0; font-weight: 600; color: var(--muted); cursor: pointer; }
  @media (pointer: coarse) { summary { min-height: var(--tap); padding-block: var(--s3); } }
  pre {
    margin: var(--s2) 0 0; padding: var(--s3); border-radius: var(--r-inner); background: var(--sunk);
    font: 500 var(--fs-mono) var(--mono); white-space: pre-wrap; overflow-wrap: anywhere;
    max-height: 12rem; overflow-y: auto;
  }
</style>
