import { pairEdges, rounded } from "../pair.ts";
import { type StepRunner, wrongKind } from "../step.ts";

declare module "../step.ts" {
  interface StepKinds {
    inside: { inside: string; of: string };
  }
}

export const step: StepRunner = {
  kind: "inside",
  run: async (page, step) => {
    if (!("inside" in step)) throw wrongKind("inside", step);
    const [target, frame] = [page.locator(step.inside).first(), page.locator(step.of).first()];
    await target.waitFor({ timeout: 5000 });
    const [a, b] = (await pairEdges(target, frame)).map(rounded);
    if (a.top < b.top || a.bottom > b.bottom)
      throw new Error(
        `${step.inside} spans ${a.top}–${a.bottom} px, outside ${step.of} at ${b.top}–${b.bottom} px`,
      );
  },
};
