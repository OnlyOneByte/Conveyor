import { type StepRunner, wrongKind } from "../step.ts";

declare module "../step.ts" {
  interface StepKinds {
    shown: { shown: true };
  }
}

export const step: StepRunner = {
  kind: "shown",
  run: async (page, step) => {
    if (!("shown" in step)) throw wrongKind("shown", step);
    await page.evaluate('document.dispatchEvent(new Event("visibilitychange"))');
  },
};
