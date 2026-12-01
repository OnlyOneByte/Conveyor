<script lang="ts">
  import { slicerFormat } from "@conveyor/shared/profile-format";
  import { tick } from "svelte";
  import type { CatalogProfile, CatalogSlicer } from "#lib/api.js";
  import { profileFacts, profileTag } from "#lib/profile-facts.js";
  import DeleteProfile from "./DeleteProfile.svelte";
  import ProfileDialog from "./ProfileDialog.svelte";

  export let profiles: CatalogProfile[];
  export let slicers: CatalogSlicer[];
  export let flavors: string[];
  export let changed: () => void;

  let [adding, deleting] = [false, false];
  let doomed: CatalogProfile | null = null;

  const plus = "M12 5v14M5 12h14";
  const chevron = "m9 6 6 6-6 6";
  const editPath = (id: string) =>
    `/settings/profiles/${id.split("/").map(encodeURIComponent).join("/")}`;

  let list: HTMLElement | undefined;
  let add: HTMLButtonElement;
  let gone: string | null = null;
  let next: string | null = null;

  function remove(profile: CatalogProfile) {
    doomed = profile;
    deleting = true;
  }

  function deleted(id: string) {
    const at = profiles.findIndex((p) => p.id === id);
    [gone, next] = [id, (profiles[at + 1] ?? profiles[at - 1])?.id ?? null];
  }

  async function land(id: string | null) {
    gone = null;
    await tick();
    const row = [...(list?.querySelectorAll<HTMLElement>("[data-id]") ?? [])].find(
      (li) => li.dataset.id === id,
    );
    const controls = row?.querySelectorAll<HTMLElement>(":scope > :is(a, button)") ?? [];
    ([...controls].at(-1) ?? add).focus();
  }

  $: if (gone && !profiles.some((p) => p.id === gone)) void land(next);
</script>

<section class="panel" aria-labelledby="profiles-h">
  <header>
    <div>
      <h2 id="profiles-h">Profiles</h2>
      <p class="sub">How the slicer turns a model into G-code for your printer.</p>
    </div>
    <button class="btn big" type="button" bind:this={add} on:click={() => (adding = true)}>
      <svg viewBox="0 0 24 24" aria-hidden="true"><path d={plus} /></svg>Add profile
    </button>
  </header>
  {#if profiles.length}
    <ul class="list" bind:this={list}>
      {#each profiles as profile (profile.id)}
        {@const href = slicerFormat(profile.slicerId) ? editPath(profile.id) : undefined}
        <li data-id={profile.id}>
          <svelte:element this={href ? "a" : "div"} class="row" {href}>
            <span class="n">
              <span class="t">
                <b>{profile.name}</b>
                <span class="tag" class:edited={profile.hasEditableContent}>{profileTag(profile)}</span>
              </span>
              <span class="facts">{profileFacts(profile, slicers)}</span>
            </span>
            {#if href}
              <span class="btn big go"><span class="word">Edit</span><svg viewBox="0 0 24 24" aria-hidden="true"><path d={chevron} /></svg></span>
            {/if}
          </svelte:element>
          {#if !profile.bundled}
            <button class="btn big danger" type="button" aria-label="Delete {profile.name}" on:click={() => remove(profile)}>Delete</button>
          {/if}
        </li>
      {/each}
    </ul>
  {:else}
    <p class="sub">No profiles yet. Add one so Make can slice.</p>
  {/if}
  <p class="note">
    Bundled profiles ship with Conveyor. You can change their settings and reset them, but not
    delete them.
  </p>
</section>

<ProfileDialog bind:open={adding} {slicers} {flavors} taken={profiles.map((p) => p.id)} {changed} />
<DeleteProfile bind:open={deleting} profile={doomed} {changed} {deleted} />

<style>
  .panel {
    display: flex; flex-direction: column; gap: var(--s4); padding: var(--s5);
    border-radius: var(--r-card); background: var(--paper); border: 1px solid var(--line);
    box-shadow: var(--lift);
  }
  header { display: flex; align-items: flex-start; flex-wrap: wrap; gap: var(--s3); }
  header div { flex: 1; min-width: 200px; display: flex; flex-direction: column; gap: var(--s0); }
  h2, p { margin: 0; }
  .sub, .note { color: var(--muted); }
  .note { font-size: var(--fs-chip); }
  .list { display: flex; flex-direction: column; margin: 0; padding: 0; list-style: none; }
  li { display: flex; align-items: center; gap: var(--s2); border-top: 1px solid var(--line); }
  li:first-child { border-top: 0; }
  .row {
    flex: 1; min-width: 0; display: flex; align-items: center; gap: var(--s3);
    padding: var(--s3) var(--s2); margin: 0 calc(-1 * var(--s2)); border-radius: var(--r-inner);
    color: inherit; text-decoration: none;
  }
  .n { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: var(--s0); }
  .t { display: flex; align-items: center; flex-wrap: wrap; gap: var(--s1) var(--s2); }
  .t b { min-width: 0; overflow-wrap: anywhere; }
  .facts { font: 500 var(--fs-chip) var(--mono); color: var(--muted); }
  .go { display: inline-flex; align-items: center; gap: var(--s1); }
  .go svg { width: 16px; height: 16px; fill: none; stroke: currentColor; stroke-width: 2.2; }
  @media (hover: hover) { a.row:hover .go { background: var(--sunk); } }
  .tag {
    display: inline-flex; align-items: center; min-height: 24px; padding: 0 var(--s2-5);
    border: 1.5px solid var(--field-line); border-radius: var(--r-pill); color: var(--muted);
    font-size: var(--fs-mono); font-weight: 600; white-space: nowrap;
  }
  .tag.edited { border-color: var(--line); background: var(--sunk); }
  .big {
    min-height: var(--tap); padding: 0 var(--s4); font-size: var(--fs-body);
    border-color: var(--field-line); text-decoration: none;
  }
  .big.danger { border-color: var(--err); }
  .big svg {
    width: 16px; height: 16px; fill: none; stroke: currentColor; stroke-width: 2.2;
    stroke-linecap: round;
  }
  @media (max-width: 759px) {
    .panel { padding: var(--s4); }
    .row { gap: var(--s2); padding-block: var(--s2); min-height: var(--tap); }
    .go { min-width: 0; width: 20px; padding: 0; border-color: transparent; }
    .go .word { display: none; }
    .t { flex-direction: column; align-items: flex-start; gap: var(--s1); }
    .tag { min-height: 20px; padding: 0 var(--s2); }
    .big.danger { padding: 0 var(--s3); margin-bottom: var(--s2-5); }
    li:has(.danger) { flex-wrap: wrap; row-gap: 0; }
    li:has(.danger) .row { flex-basis: 100%; padding-bottom: var(--s1-5); }
  }
</style>
