import { describe, expect, test } from "bun:test";
import {
  memoiseImport,
  NO_RENDERER,
  NO_WEBGL,
  OLD_WEBGL,
  webglProblem,
} from "./viewport-canvas.js";

const canvasWith = (contexts: Record<string, unknown>) => {
  const asked: string[] = [];
  const make = () => ({
    getContext: (kind: string) => {
      asked.push(kind);
      return contexts[kind] ?? null;
    },
  });
  return { make, asked };
};

describe("webglProblem", () => {
  test("WebGL 2 is what the preview needs, and then nothing else is asked for", () => {
    const { make, asked } = canvasWith({ webgl2: {} });
    expect(webglProblem(make)).toBeNull();
    expect(asked).toEqual(["webgl2"]);
  });

  test("WebGL 1 alone is on but too old, because three.js only draws with WebGL 2", () => {
    const { make, asked } = canvasWith({ webgl: {} });
    expect(webglProblem(make)).toBe(OLD_WEBGL);
    expect(asked).toEqual(["webgl2", "webgl"]);
  });

  test("a browser with WebGL turned off has none", () => {
    const { make, asked } = canvasWith({});
    expect(webglProblem(make)).toBe(NO_WEBGL);
    expect(asked).toEqual(["webgl2", "webgl"]);
  });

  test("a canvas that throws counts as no WebGL, not an error page", () => {
    const broken = () => ({
      getContext: (): unknown => {
        throw new Error("Error creating WebGL context.");
      },
    });
    expect(webglProblem(broken)).toBe(NO_WEBGL);
    expect(
      webglProblem(() => {
        throw new Error("no canvas");
      }),
    ).toBe(NO_WEBGL);
  });

  test("the placeholder says why the preview is missing", () => {
    expect(NO_WEBGL).toBe("The 3D preview needs WebGL, which this browser has turned off.");
    expect(OLD_WEBGL).toBe("This browser's WebGL is too old for the 3D preview.");
    expect(NO_RENDERER).toBe("The 3D preview couldn't start in this browser.");
  });
});

describe("memoiseImport", () => {
  test("imports once and hands every caller the same promise", async () => {
    let calls = 0;
    const load = memoiseImport(async () => {
      calls++;
      return { default: "canvas" };
    });
    const first = load();
    const second = load();
    expect(second).toBe(first);
    expect(await first).toEqual({ default: "canvas" });
    expect(load()).toBe(first);
    expect(calls).toBe(1);
  });

  test("passes a failed import to its caller, then lets the next call try again", async () => {
    let calls = 0;
    const load = memoiseImport(async () => {
      calls++;
      if (calls === 1) throw new Error("chunk failed");
      return { default: "canvas" };
    });
    await expect(load()).rejects.toThrow("chunk failed");
    expect(await load()).toEqual({ default: "canvas" });
    expect(calls).toBe(2);
  });

  test("a failed early load nobody awaits raises no unhandled rejection", async () => {
    const unhandled: unknown[] = [];
    const record = (reason: unknown) => unhandled.push(reason);
    process.on("unhandledRejection", record);
    try {
      const load = memoiseImport(() => Promise.reject(new Error("chunk failed")));
      void load();
      await new Promise((resolve) => setTimeout(resolve, 20));
      expect(unhandled).toEqual([]);
    } finally {
      process.off("unhandledRejection", record);
    }
  });
});
