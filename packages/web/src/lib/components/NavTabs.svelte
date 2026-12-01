<script lang="ts">
  import { onMount } from "svelte";
  import { page } from "$app/state";

  const TABS = [
    {
      href: "/",
      label: "Make",
      icon: "M12 3 4 7.5v9L12 21l8-4.5v-9L12 3ZM4 7.5l8 4.5 8-4.5M12 12v9",
    },
    { href: "/jobs", label: "Jobs", icon: "M8 6h12M8 12h12M8 18h12M4 6h.01M4 12h.01M4 18h.01" },
    { href: "/printers", label: "Printers", icon: "M5 3h14v4H5zM3 7h18v10H3zM8 17v4h8v-4" },
    { href: "/settings", label: "Settings", icon: "M4 7h9M17 7h3M4 17h3M11 17h9M15 5v4M9 15v4" },
  ];
  export let bottom = false;
  let nav: HTMLElement;
  let held: HTMLAnchorElement | null = null;

  function enter(event: FocusEvent) {
    held = event.target instanceof HTMLAnchorElement ? event.target : null;
  }

  function leave(event: FocusEvent) {
    if (event.relatedTarget || held?.checkVisibility()) held = null;
  }

  onMount(() => {
    const phone = matchMedia("(max-width: 759px)");
    const follow = () => {
      const here = document.activeElement;
      if (!held || nav.checkVisibility() || (here !== held && here !== document.body)) return;
      const href = held.getAttribute("href");
      held = null;
      [...document.querySelectorAll<HTMLAnchorElement>("nav.tabs a")]
        .find((link) => !nav.contains(link) && link.getAttribute("href") === href)
        ?.focus();
    };
    phone.addEventListener("change", follow);
    return () => phone.removeEventListener("change", follow);
  });
  const on = (href: string, path: string) => (href === "/" ? path === "/" : path.startsWith(href));
</script>

<nav class="tabs" class:bottom aria-label="Main" bind:this={nav} on:focusin={enter} on:focusout={leave}>
  {#each TABS as tab (tab.href)}
    <a href={tab.href} aria-current={on(tab.href, page.url.pathname) ? "page" : undefined}>
      <svg viewBox="0 0 24 24" aria-hidden="true"><path d={tab.icon} /></svg>{tab.label}
    </a>
  {/each}
</nav>

<style>
  .tabs.bottom { display: none; }
  .tabs { display: flex; gap: var(--s1); padding: var(--s1); border-radius: var(--r-chip); background: var(--sunk); border: 1px solid var(--line); }
  .tabs a { position: relative; display: flex; align-items: center; gap: var(--s2); min-height: 38px; padding: 0 var(--s4); border-radius: var(--r-inner); font-weight: 600; color: var(--muted); text-decoration: none; white-space: nowrap; }
  @media (hover: hover) { .tabs a:hover { color: var(--ink); } }
  .tabs a[aria-current="page"] { background: var(--paper); color: var(--ink); box-shadow: var(--lift); }
  .tabs a[aria-current="page"]::after { content: ""; position: absolute; inset: auto var(--s3) 3px; height: 3px; border-radius: var(--r-pill); background: var(--live); }
  svg { width: 18px; height: 18px; flex: none; fill: none; stroke: currentColor; stroke-width: 1.75; stroke-linecap: round; stroke-linejoin: round; }
  @media (max-width: 759px) {
    .tabs:not(.bottom) { display: none; }
    .tabs.bottom { display: grid; }
    .tabs { position: fixed; z-index: 30; left: 0; right: 0; bottom: 0; height: var(--tabbar); display: grid; grid-template-columns: repeat(4, 1fr); gap: 0; padding: var(--s2) var(--s2-5) calc(var(--s2) + env(safe-area-inset-bottom)); border-radius: 0; border-width: 1px 0 0; border-color: var(--line-2); background: var(--paper); }
    .tabs a { flex-direction: column; justify-content: center; gap: var(--s1); min-height: 56px; padding: 0; border-radius: var(--r-card); font-size: var(--fs-mono); }
    .tabs a[aria-current="page"] { background: var(--sunk); box-shadow: none; }
    .tabs a[aria-current="page"]::after { inset: 0 30% auto; }
    .tabs svg { width: 22px; height: 22px; }
  }
</style>
