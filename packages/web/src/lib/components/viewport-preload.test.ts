import { describe, expect, test } from "bun:test";
import { keptCheck, NO_WEBGL, OLD_WEBGL, preloadViewportCanvas } from "./viewport-canvas.js";

const counting = () => {
  const loads = { count: 0 };
  const load = async () => {
    loads.count++;
  };
  return { loads, load };
};

const browser = (answers: (string | null)[]) => {
  const seen = { canvases: 0 };
  const make = () => {
    const granted = answers[seen.canvases++] ?? null;
    return { getContext: (kind: string) => (kind === granted ? {} : null) };
  };
  return { seen, make };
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

describe("keptCheck", () => {
  test("keeps a passed check, so Make's preload and the preview probe the browser once", () => {
    const { seen, make } = browser(["webgl2"]);
    const check = keptCheck(make);
    expect([check(), check(), seen.canvases]).toEqual([null, null, 1]);
  });

  test("checks again after a refusal, so WebGL that comes back later still draws", () => {
    const { seen, make } = browser([null, null, "webgl2"]);
    const check = keptCheck(make);
    expect([check(), seen.canvases]).toEqual([NO_WEBGL, 2]);
    expect([check(), seen.canvases]).toEqual([null, 3]);
  });

  test("two refusals in a row are both reported, each from its own probe", () => {
    const { seen, make } = browser([]);
    const check = keptCheck(make);
    expect([check(), check(), seen.canvases]).toEqual([NO_WEBGL, NO_WEBGL, 4]);
  });
});
