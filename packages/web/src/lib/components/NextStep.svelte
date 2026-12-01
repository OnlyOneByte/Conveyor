<script lang="ts">
  export let name: string;
</script>

<div class="next" role="status">
  <p><b>{name} is set up.</b> Next, make something to print.</p>
  <a class="btn primary" href="/">Make something</a>
</div>

<style>
  .next {
    display: flex; align-items: center; flex-wrap: wrap; gap: var(--s3) var(--s4); margin: 0 0 var(--s4);
    padding: var(--s3) var(--s3) var(--s3) var(--s4); border: 1.5px solid var(--ok); border-radius: var(--r-card);
    background: color-mix(in oklch, var(--ok) 8%, var(--paper));
    animation: land var(--t-move) var(--ease-pop) both;
  }
  p { flex: 1; min-width: 200px; margin: 0; color: var(--muted); }
  b { color: var(--ink); }
  .btn { min-height: var(--tap); padding: 0 var(--s4); text-decoration: none; }
</style>
