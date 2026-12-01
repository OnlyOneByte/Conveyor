import { type StepRunner, wrongKind } from "../step.ts";

declare module "../step.ts" {
  interface StepKinds {
    click: { click: string; at?: readonly [number, number] };
  }
}

export const step: StepRunner = {
  kind: "click",
  run: async (page, step) => {
    if (!("click" in step)) throw wrongKind("click", step);
    const position = step.at && { x: step.at[0], y: step.at[1] };
    await page.locator(step.click).first().click({ position });
  },
};
