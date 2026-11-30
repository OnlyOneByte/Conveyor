import { pairEdges, rounded } from "../pair.ts";
import { type StepRunner, wrongKind } from "../step.ts";

declare module "../step.ts" {
  interface StepKinds {
    bottoms: { bottoms: string; with: string };
  }
}

export const step: StepRunner = {
  kind: "bottoms",
  run: async (page, step) => {
    if (!("bottoms" in step)) throw wrongKind("bottoms", step);
    const [target, anchor] = [page.locator(step.bottoms).first(), page.locator(step.with).first()];
    await target.waitFor({ timeout: 5000 });
    const [a, b] = (await pairEdges(target, anchor)).map((edges) => rounded(edges).bottom);
    if (a !== b)
      throw new Error(`${step.bottoms} ends at ${a} px, but ${step.with} ends at ${b} px`);
  },
};
