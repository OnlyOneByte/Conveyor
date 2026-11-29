import type { Page } from "playwright";
import { type StepRunner, wrongKind } from "../step.ts";

declare module "../step.ts" {
  interface StepKinds {
    noWebgl: { noWebgl: true | "after-probe" | "webgl1" };
  }
}

const POLL_MS = 100;
const CHECK_MS = 15000;

const MODES = {
  all: { allowed: 0, refused: "/webgl/i" },
  "after-probe": { allowed: 1, refused: "/webgl/i" },
  webgl1: { allowed: 0, refused: "/webgl2/i" },
};

const refuseWebgl = ({ allowed, refused }: (typeof MODES)["all"]) => `{
  const real = HTMLCanvasElement.prototype.getContext;
  const webgl = { granted: 0, refused: 0 };
  window.__webgl = webgl;
  Object.defineProperty(HTMLCanvasElement.prototype, "getContext", {
    value(kind, ...rest) {
      if (!/webgl/i.test(kind)) return Reflect.apply(real, this, [kind, ...rest]);
      if (${refused}.test(kind) && webgl.granted >= ${allowed}) {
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
    const mode = step.noWebgl === true ? "all" : step.noWebgl;
    await page.addInitScript({ content: refuseWebgl(MODES[mode]) });
    await page.reload({ waitUntil: "load" });
    if (mode === "all") return;
    for (let waited = 0; waited < CHECK_MS; waited += POLL_MS) {
      const seen = await counts(page);
      if (seen && seen.granted >= 1 && seen.refused >= 1) return;
      await new Promise((resolve) => setTimeout(resolve, POLL_MS));
    }
    const seen = JSON.stringify(await counts(page));
    throw new Error(`noWebgl ${mode}: wanted a context granted and one refused; saw ${seen}`);
  },
};
