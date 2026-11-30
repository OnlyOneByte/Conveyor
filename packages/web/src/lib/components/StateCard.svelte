<script lang="ts">
  export let title: string;
  export let tone: "empty" | "err" = "empty";
  export let level: "h2" | "h3" | "p" = "p";
  export let role: "alert" | null = null;
  export let art: "belt" | "printer" | null = null;
</script>

<div class="state enter {tone} {art ?? ''}" {role}>
  <svelte:element this={level} class="t">
    {#if tone === "err"}
      <svg viewBox="0 0 20 20" aria-hidden="true">
        <circle cx="10" cy="10" r="7.75" /><path d="M10 6v4.75M10 13.75v.01" />
      </svg>
    {/if}{title}
  </svelte:element>
  <slot />
</div>

<style>
  .state {
    display: grid; gap: var(--s2); justify-items: start; margin: 0; padding: var(--s5);
    border: 1px dashed var(--line-2); border-radius: var(--r-card); color: var(--muted);
  }
  .err {
    border: 1.5px solid var(--err);
    background: color-mix(in oklch, var(--err) 8%, var(--paper));
  }
  .t {
    display: flex; align-items: center; gap: var(--s2); margin: 0;
    color: var(--ink); font: 700 var(--fs-section) var(--display);
  }
  svg {
    flex: none; width: 20px; height: 20px; fill: none; stroke: var(--err); stroke-width: 1.75;
    stroke-linecap: round;
  }
  .belt, .printer { position: relative; }
  .belt::before, .printer::before, .belt::after, .printer::after { content: ""; display: block; }
  .belt::before {
    width: min(100%, 320px); height: 18px; margin-top: var(--s6); border-radius: var(--r-pill);
    background: repeating-linear-gradient(90deg, var(--tread) 0 3px, transparent 3px 26px), var(--belt);
    animation: creep calc(var(--t-tread) * 4) linear 6;
  }
  .belt::after, .printer::after { position: absolute; translate: -50% 0; border: 2px solid var(--accent); background: var(--paper); }
  .belt::after {
    top: calc(var(--s5) + var(--s6) - 28px); left: calc(var(--s5) + min(100% - 2 * var(--s5), 320px) / 2);
    width: 48px; height: 30px; border-top-width: 5px; border-radius: var(--r-inner) var(--r-inner) var(--r-tiny) var(--r-tiny);
  }
  .printer::before {
    width: 120px; height: 88px; border: 2px solid var(--line-2); border-radius: var(--r-inner);
    background:
      linear-gradient(var(--line-2), var(--line-2)) 0 16px / 100% 2px no-repeat,
      linear-gradient(var(--line-2), var(--line-2)) 16px 62px / 84px 2px no-repeat;
  }
  .printer::after { top: calc(var(--s5) + 11px); left: calc(var(--s5) + 60px); width: 22px; height: 16px; border-radius: var(--r-tiny); }
  :global([data-theme="dark"]) .belt::before { box-shadow: 0 0 0 1px var(--faint); }
  @keyframes creep { to { background-position: 26px 0, 0 0; } }
  @media (prefers-reduced-motion: reduce) { .belt::before { animation: none; } }
  .state :global(p) { margin: 0; }
  .state :global(.btn) {
    min-height: var(--tap); padding: 0 var(--s4); font-size: var(--fs-body); text-decoration: none;
  }
</style>
