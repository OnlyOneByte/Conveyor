<script lang="ts">
  import { createEventDispatcher, tick } from "svelte";
  import { announce } from "#lib/announce.js";
  import { type Drag, dragKind, isStl } from "#lib/drag-file.js";
  import { fileSize } from "#lib/make.js";
  import type { Size } from "#lib/stl-size.js";
  import ErrorDetails from "./ErrorDetails.svelte";
  import Notice from "./Notice.svelte";

  export let file: File | null = null;
  export let bed: Size | undefined = undefined;
  export let printer = "";
  export let uploading = false;
  export let ready = false;
  export let error = "";
  export let why: string | null = null;

  const dispatch = createEventDispatcher<{ file: File; clear: null }>();

  $: fileName = file?.name ?? "";
  $: size = file?.size ?? 0;
  let drag: Drag = null;
  let took = false;
  let picks = 0;
  let input: HTMLInputElement;
  let last: File | null = null;
  let again: HTMLButtonElement | null = null;
  let retried = false;

  $: if (retried && !uploading && (ready || error)) {
    retried = false;
    void tick().then(() => (ready ? input : again)?.focus());
  }

  function take(file: File | null | undefined, dropped = false) {
    drag = null;
    if (!file) return;
    [picks, last] = [picks + 1, file];
    if (dropped && isStl(file.name)) {
      took = true;
      void announce(`Uploading ${file.name}.`);
    }
    dispatch("file", file);
  }

  function leave(event: DragEvent) {
    const [box, to] = [event.currentTarget, event.relatedTarget];
    if (!(box instanceof Node && to instanceof Node && box.contains(to))) drag = null;
  }
</script>

<div class="up">
<label
  class="drop" class:over={drag === "stl"} class:wrong={drag === "wrong"} class:ready class:took
  on:dragenter|preventDefault={(event) => (drag = dragKind(event.dataTransfer))}
  on:dragover|preventDefault={(event) => (drag ??= dragKind(event.dataTransfer))}
  on:dragleave={leave}
  on:animationend={(event) => event.target === event.currentTarget && (took = false)}
  on:drop|preventDefault={(event) => take(event.dataTransfer?.files?.[0], true)}
>
  <input
    type="file" accept=".stl" aria-describedby={error ? "upload-error" : undefined}
    aria-invalid={error ? "true" : undefined}
    bind:this={input}
    on:change={(event) => (take(event.currentTarget.files?.[0]), (event.currentTarget.value = ""))}
  />
  {#if drag === "stl"}
    <b>Drop to upload</b><span>STL files only. Let go anywhere in this box.</span>
  {:else if drag === "wrong"}
    <b>That isn't an STL file</b><span>Drop a file whose name ends in .stl.</span>
  {:else if uploading}
    <b>Uploading {fileName}…</b>
  {:else if ready}
    <b>{fileName}</b><span>{fileSize(size)} · ready to print. Drop another file to replace it.</span>
  {:else}
    <b>Drop an STL file here</b><span>or click to choose one</span>
  {/if}
</label>
{#if error}
  <div class="fail">
    {#if why && last}
      <Notice tone="err" title="The file didn't upload" role="alert" stamp={picks}>
        <span id="upload-error" slot="message">{error}</span>
        <ErrorDetails detail={why} />
        <button class="btn" type="button" slot="action" bind:this={again} on:click={() => ((retried = true), take(last))}>Try again</button>
      </Notice>
    {:else}
      <Notice tone="err" title="The file didn't upload" role="alert" stamp={picks}>
        <span id="upload-error" slot="message">{error}</span>
        <ErrorDetails detail={why} />
      </Notice>
    {/if}
  </div>
{/if}
{#if ready && file}
  {#await import("./StlFit.svelte") then fit}
    <svelte:component this={fit.default} {file} {bed} {printer} />
  {:catch}
    <p class="unsized" role="status">
      Conveyor couldn't check this file's size. The slicer still checks it when you print.
    </p>
  {/await}
{/if}
{#if ready}
  <button type="button" class="btn clear" on:click={() => (dispatch("clear", null), input.focus())}>
    Remove file
  </button>
{/if}
</div>

<style>
  .drop {
    position: relative; display: grid; place-items: center; gap: var(--s1); min-height: 148px;
    padding: var(--s5); border: 2px dashed var(--field-line); border-radius: var(--r-card);
    background: var(--paper); text-align: center; cursor: pointer;
  }
  .drop {
    transition: border-color var(--t-fast), background-color var(--t-fast), box-shadow var(--t-fast),
      translate var(--t-fast);
  }
  .drop.over {
    border-color: var(--accent); background: var(--sunk); box-shadow: var(--lift-hi);
    translate: 0 calc(-1 * var(--s0));
  }
  .drop.wrong { border-color: var(--err); background: var(--sunk); }
  .drop.wrong b { color: var(--err); }
  .drop.took { animation: took var(--t-move) var(--ease-pop); }
  @keyframes took { from { scale: 0.97; } }
  @media (hover: hover) { .drop:hover:not(.over, .wrong) { border-color: var(--ink); } }
  .drop:focus-within { outline: 3px solid var(--focus); outline-offset: 2px; }
  .drop.ready { border-style: solid; border-color: var(--ok); }
  b { font-size: var(--fs-section); overflow-wrap: anywhere; }
  span { color: var(--muted); }
  input { position: absolute; inset: 0; width: 100%; height: 100%; opacity: 0; cursor: pointer; }
  .up { display: flex; flex-direction: column; align-items: stretch; }
  .fail { margin: var(--s2) 0 0; }
  .unsized { margin: var(--s2) 0 0; color: var(--muted); }
  @media (max-width: 759px) { .fail { order: -1; margin: 0 0 var(--s2); } }
  .clear { align-self: flex-start; margin-top: var(--s2); }
</style>
