import { type StepRunner, wrongKind } from "../step.ts";

declare module "../step.ts" {
  interface StepKinds {
    settled: { settled: string };
  }
}

interface Box {
  contains(other: unknown): boolean;
}

declare const document: {
  querySelector(selector: string): Box | null;
  getAnimations(): {
    effect: { target?: Box | null; getComputedTiming(): { endTime?: number | string } } | null;
    finished: Promise<unknown>;
  }[];
};

const LIMIT_MS = 5000;

export const step: StepRunner = {
  kind: "settled",
  run: async (page, step) => {
    if (!("settled" in step)) throw wrongKind("settled", step);
    await page.locator(step.settled).first().waitFor({ timeout: LIMIT_MS });
    const left = await page.evaluate(
      async ({ selector, ms }) => {
        const root = document.querySelector(selector);
        const moving = document.getAnimations().filter(({ effect }) => {
          const target = effect?.target;
          const end = effect?.getComputedTiming().endTime;
          if (!root || !target || typeof end !== "number" || !Number.isFinite(end)) return false;
          return target.contains(root) || root.contains(target);
        });
        const done = Promise.all(moving.map((a) => a.finished.catch(() => undefined)));
        const late = new Promise((stop) => setTimeout(() => stop("late"), ms));
        return (await Promise.race([done, late])) === "late" ? moving.length : 0;
      },
      { selector: step.settled, ms: LIMIT_MS },
    );
    if (left)
      throw new Error(`settled ${step.settled}: ${left} animations still ran after ${LIMIT_MS} ms`);
  },
};
