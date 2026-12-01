<script lang="ts">
  import type { Row } from "#lib/jobs-list.js";

  export let row: Row;
  export let selected = false;
  export let retry: ((row: Row) => void) | null = null;

  $: label = [row.name, row.printer && `on ${row.printer}`, row.status, row.time]
    .filter(Boolean)
    .join(", ");
  $: more = [row.why && `why-${row.id}`, row.note && `note-${row.id}`].filter(Boolean).join(" ");
  $: can = Boolean(retry && row.state === "failed" && row.request);
</script>

<li>
  <a class="row s-{row.state}" class:sel={selected} class:landed={row.landed} class:can href="/jobs/{row.id}" tabindex={selected ? 0 : -1} data-id={row.id} aria-describedby={more || undefined}>
    <span class="sr">{label}</span>
    <span class="g" style="--p: {row.progress}" aria-hidden="true">{row.state === "done" ? "✓" : row.state === "failed" ? "!" : ""}</span>
    <span class="name">
      <b aria-hidden="true">{row.name}</b>
      {#if row.why}<span class="why" id="why-{row.id}" aria-hidden="true">{row.why}</span>{/if}
      {#if row.note}<span class="note" id="note-{row.id}" aria-hidden="true">Note: {row.note}</span>{/if}
    </span>
    {#if row.printer}<span class="pr" title={row.printer} aria-hidden="true">{row.printer}</span>{/if}
    <span class="st" aria-hidden="true">{row.status}</span>
    <span class="tm" aria-hidden="true">{row.time}</span>
  </a>
  {#if can}
    <button class="btn again" type="button" tabindex={selected ? 0 : -1} aria-label="Retry {row.name}" on:click={() => retry?.(row)}>Retry</button>
  {/if}
</li>

<style>
  .row {
    position: relative; display: grid; gap: 0 var(--s3-5); align-content: center; align-items: center;
    grid-template-areas: "g b pr st tm" ". why . . ." ". note . . .";
    grid-template-columns: 28px minmax(0, 1fr) 150px 170px 130px;
    min-height: 56px; padding: var(--s2) var(--s4); border-top: 1px solid var(--line);
    color: var(--ink); text-decoration: none;
  }
  li:first-child .row { border-top: 0; }
  li { position: relative; }
  .row.can { padding-bottom: calc(var(--s2) * 2 + var(--s6)); }
  .again { position: absolute; left: calc(var(--s4) + 28px + var(--s3-5)); bottom: var(--s2); min-height: var(--s6); }
  @media (pointer: coarse) { .row.can { padding-bottom: calc(var(--s2) * 2 + var(--tap)); } .again { min-height: var(--tap); } }
  @media (hover: hover) { .row:hover { background: var(--sunk); } }
  .row.sel { background: var(--sunk); box-shadow: inset 3px 0 0 var(--focus); }
  .row:focus-visible { outline-offset: -3px; }
  .name { display: contents; }
  .g { grid-area: g; }
  b {
    grid-area: b; min-width: 0; overflow: hidden; font-weight: 700;
    text-overflow: ellipsis; white-space: nowrap;
  }
  .why {
    grid-area: why; margin-top: calc(var(--s0) / 2); color: var(--ink); font-size: var(--fs-chip);
    line-height: 1.4;
  }
  .note {
    grid-area: note; display: -webkit-box; overflow: hidden; margin-top: calc(var(--s0) / 2);
    color: var(--muted);
    font-size: var(--fs-mono); line-height: 1.4; -webkit-box-orient: vertical;
    -webkit-line-clamp: 2; line-clamp: 2;
  }
  .pr { grid-area: pr; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .st { grid-area: st; }
  .tm { grid-area: tm; }
  .pr, .st, .tm { font: 500 var(--fs-mono) var(--mono); color: var(--muted); }
  .s-failed .st { color: var(--err); }
  .tm { white-space: nowrap; }
  .g { --ring: var(--live); position: relative; display: grid; place-items: center; width: 22px; height: 22px; border-radius: 50%; background: conic-gradient(var(--ring) calc(var(--p) * 1turn), var(--line-2) 0); color: var(--paper); font: 800 var(--fs-mono) / 1 var(--display); }
  .g::before { content: ""; position: absolute; inset: 3px; border-radius: 50%; background: var(--paper); }
  .s-done .g, .s-failed .g { background: var(--ring); }
  .s-done .g::before, .s-failed .g::before { display: none; }
  .s-done .g { --ring: var(--ok); }
  .landed { animation: arrived var(--t-hop) var(--ease-move); }
  .landed .g { animation: land var(--t-move) var(--ease-pop) var(--t-fast) both; }
  @keyframes arrived { from { background: var(--sunk); } }
  .s-failed .g { --ring: var(--err); }
  .s-canceled .g { --ring: var(--off); }
  .s-canceled b { color: var(--muted); text-decoration: line-through; }
  .s-queued .g { background: none; border: 2px dashed var(--muted); }
  .s-queued .g::before { display: none; }
  @media (max-width: 759px) {
    .row {
      grid-template-areas: "g b st" ". why why" ". note note";
      grid-template-columns: 24px minmax(0, 1fr) auto;
      gap: 0 var(--s2-5); padding: var(--s2-5) var(--s3);
    }
    .pr, .tm { display: none; }
    .st { text-align: right; }
    .again { left: calc(var(--s3) + 24px + var(--s2-5)); }
  }
</style>
