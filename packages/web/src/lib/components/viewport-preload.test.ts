import { afterEach, describe, expect, test } from "bun:test";
import { NO_WEBGL, OLD_WEBGL, preloadViewportCanvas, webglProblem } from "./viewport-canvas.js";

const counting = () => {
  const loads = { count: 0 };
  const load = async () => {
    loads.count++;
  };
  return { loads, load };
};

describe("preloadViewportCanvas", () => {
  test("with WebGL 2 it starts the 3D chunk's download", () => {
    const { loads, load } = counting();
    preloadViewportCanvas(() => null, load);
    expect(loads.count).toBe(1);
  });

  test("without WebGL 2 it downloads nothing, since the preview can't draw", () => {
    for (const problem of [OLD_WEBGL, NO_WEBGL]) {
      const { loads, load } = counting();
      preloadViewportCanvas(() => problem, load);
      expect(loads.count).toBe(0);
    }
  });
});

describe("webglProblem on the page", () => {
  const real = Reflect.get(globalThis, "document");
  afterEach(() => Reflect.set(globalThis, "document", real));

  test("probes the browser once, so Make's preload and the preview agree", () => {
    let canvases = 0;
    Reflect.set(globalThis, "document", {
      createElement: () => {
        canvases++;
        return { getContext: (kind: string) => (kind === "webgl2" ? {} : null) };
      },
    });
    const first = webglProblem();
    expect(webglProblem()).toBe(first);
    expect(canvases).toBeLessThanOrEqual(1);
  });
});
