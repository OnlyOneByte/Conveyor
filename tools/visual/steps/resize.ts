import { type StepRunner, wrongKind } from "../step.ts";

declare const requestAnimationFrame: (run: (time: number) => void) => number;

declare module "../step.ts" {
  interface StepKinds {
    resize: { resize: readonly [number, number] };
  }
}

export const step: StepRunner = {
  kind: "resize",
  run: async (page, step) => {
    if (!("resize" in step)) throw wrongKind("resize", step);
    const [width, height] = step.resize;
    await page.setViewportSize({ width, height });
    await page.evaluate(() => new Promise(requestAnimationFrame));
  },
};
