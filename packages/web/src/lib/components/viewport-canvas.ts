import type ViewportCanvas from "./ViewportCanvas.svelte";

export function memoiseImport<T>(load: () => Promise<T>): () => Promise<T> {
  let pending: Promise<T> | undefined;
  return () => {
    if (!pending) {
      const loading = load();
      pending = loading;
      loading.catch(() => {
        if (pending === loading) pending = undefined;
      });
    }
    return pending;
  };
}

export const NO_WEBGL = "The 3D preview needs WebGL, which this browser has turned off.";

export const OLD_WEBGL = "This browser's WebGL is too old for the 3D preview.";

export const NO_RENDERER = "The 3D preview couldn't start in this browser.";

type Probe = { getContext(kind: string): unknown };

const has = (make: () => Probe, kind: string): boolean => {
  try {
    return Boolean(make().getContext(kind));
  } catch {
    return false;
  }
};

const problemOf = (make: () => Probe): string | null => {
  if (has(make, "webgl2")) return null;
  return has(make, "webgl") ? OLD_WEBGL : NO_WEBGL;
};

export function keptCheck(make: () => Probe): () => string | null {
  let drew = false;
  return () => {
    if (drew) return null;
    const problem = problemOf(make);
    drew = problem === null;
    return problem;
  };
}

const browserCheck = keptCheck(() => document.createElement("canvas"));

export function webglProblem(make?: () => Probe): string | null {
  return make ? problemOf(make) : browserCheck();
}

export const loadViewportCanvas = memoiseImport<{ default: typeof ViewportCanvas }>(
  () => import("./ViewportCanvas.svelte"),
);

export function preloadViewportCanvas(
  problem: () => string | null = webglProblem,
  load: () => Promise<unknown> = loadViewportCanvas,
): void {
  if (problem() === null) void load();
}
