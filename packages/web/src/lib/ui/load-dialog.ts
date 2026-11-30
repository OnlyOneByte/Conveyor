export const loadDialog = () =>
  import("./Dialog.svelte").then(
    (m) => m.default,
    () => null,
  );
