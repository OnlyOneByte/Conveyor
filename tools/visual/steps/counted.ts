import { type StepRunner, wrongKind } from "../step.ts";

declare module "../step.ts" {
  interface StepKinds {
    counted: { counted: true };
  }
}

export const step: StepRunner = {
  kind: "counted",
  run: async (page, step) => {
    if (!("counted" in step)) throw wrongKind("counted", step);
    const done = await page.evaluate(async () => {
      const now = new Date();
      const since = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
      const r = await fetch(`/api/jobs-history/counts?since=${since}`, {
        signal: AbortSignal.timeout(10_000),
      });
      if (!r.ok) throw new Error(`counts answered ${r.status}`);
      const counts: unknown = await r.json();
      const done =
        typeof counts === "object" && counts !== null && "done" in counts ? counts.done : null;
      if (typeof done !== "number") throw new Error(`counts answered ${JSON.stringify(counts)}`);
      return done;
    });
    const shown = (text: RegExp) =>
      page.locator("#belt").getByText(text).locator("visible=true").first();
    if ((await shown(/\d+ today/).count()) === 0) return;
    await shown(new RegExp(`(?<!\\d)${done} today`)).waitFor({ timeout: 15000 });
  },
};
