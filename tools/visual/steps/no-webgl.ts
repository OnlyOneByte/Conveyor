import type { Page } from "playwright";
import { type StepRunner, wrongKind } from "../step.ts";

declare module "../step.ts" {
  interface StepKinds {
    noWebgl: { noWebgl: true | "after-probe" };
  }
}

const POLL_MS = 100;
const CHECK_MS = 15000;

const refuseWebgl = (allowed: number) => `{
  const real = HTMLCanvasElement.prototype.getContext;
  const webgl = { granted: 0, refused: 0 };
  window.__webgl = webgl;
  Object.defineProperty(HTMLCanvasElement.prototype, "getContext", {
    value(kind, ...rest) {
      if (!/webgl/i.test(kind)) return Reflect.apply(real, this, [kind, ...rest]);
      if (webgl.granted >= ${allowed}) {
        webgl.refused++;
        return null;
      }
      const context = Reflect.apply(real, this, [kind, ...rest]);
      if (context) webgl.granted++;
      return context;
    },
  });
}`;

type Counts = { granted: number; refused: number } | undefined;

const counts = (page: Page): Promise<Counts> => page.evaluate("window.__webgl");

export const step: StepRunner = {
  kind: "noWebgl",
  run: async (page, step) => {
    if (!("noWebgl" in step)) throw wrongKind("noWebgl", step);
    const afterProbe = step.noWebgl === "after-probe";
    await page.addInitScript({ content: refuseWebgl(afterProbe ? 1 : 0) });
    await page.reload({ waitUntil: "load" });
    if (!afterProbe) return;
    for (let waited = 0; waited < CHECK_MS; waited += POLL_MS) {
      const seen = await counts(page);
      if (seen && seen.granted >= 1 && seen.refused >= 1) return;
      await new Promise((resolve) => setTimeout(resolve, POLL_MS));
    }
    const seen = JSON.stringify(await counts(page));
    throw new Error(`noWebgl after-probe: wanted the probe granted, then a refusal; saw ${seen}`);
  },
};
