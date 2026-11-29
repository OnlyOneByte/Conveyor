<script lang="ts">
  export let title: string;
  export let tone: string;
  export let pill: string;
  export let meta: string;
  export let when: string;
  export let stretch = true;

  let was = tone;
  let landed = false;
  $: if (tone !== was) {
    landed = true;
    was = tone;
  }
</script>

<a class="crumb" href="/jobs">← Jobs</a>
<div class="head">
  <div class="t">
    <h1 id="job-title">{title}</h1>
    <p class="meta">
      {#if pill}{#key tone}<span class="pill {tone}" class:landed>{pill}</span>{/key}{/if}
      <span>{meta}</span>
      {#if when}<span>{when}</span>{/if}
    </p>
    <slot name="status" />
  </div>
  <div class="acts" class:stretch><slot /></div>
</div>

<style>
  h1 { margin: 0; font-size: var(--fs-title); line-height: 1.05; letter-spacing: -0.04em; }
  .crumb { font-weight: 600; color: var(--muted); text-decoration: none; }
  @media (pointer: coarse) { .crumb { display: inline-flex; align-items: center; min-height: var(--tap); } }
  .head {
    display: flex; align-items: flex-start; gap: var(--s4); flex-wrap: wrap;
    margin: var(--s2) 0 var(--s5);
  }
  .t { flex: 1; min-width: 260px; display: flex; flex-direction: column; gap: var(--s2); }
  .meta {
    display: flex; flex-wrap: wrap; align-items: center; gap: var(--s2) var(--s3);
    margin: 0; color: var(--muted);
  }
  .pill {
    display: inline-flex; align-items: center; min-height: 28px; padding: 0 var(--s2-5);
    border: 1.5px solid currentColor; border-radius: var(--r-pill); font-weight: 700;
  }
  .pill.landed { animation: land var(--t-move) var(--ease-pop) both; }
  .pill.done { color: var(--ok); }
  .pill.failed { color: var(--err); }
  .pill.canceled { color: var(--off); }
  .pill.live { color: var(--live); }
  .pill.queued { color: var(--muted); }
  .acts { display: flex; gap: var(--s2); flex-wrap: wrap; }
  .acts:empty { display: none; }
  @media (max-width: 759px) {
    .acts.stretch { width: 100%; }
    .acts.stretch > :global(*) { flex: 1; }
  }
</style>
