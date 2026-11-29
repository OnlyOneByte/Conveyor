import { describe, expect, test } from "bun:test";
import { harness } from "../test/helpers/pipeline-harness";

describe("a failed progress write", () => {
  test("is logged and the job carries on, with no unhandled rejection", async () => {
    const unhandled: unknown[] = [];
    const record = (reason: unknown) => unhandled.push(reason);
    process.on("unhandledRejection", record);
    const logs: string[] = [];
    try {
      const h = harness({
        generate: async (ctx) => ctx.report(0.5, "halfway"),
        submit: async (ctx) => ctx.reportUpload?.(1, 10),
        deps: (base) => ({
          log: (msg) => logs.push(msg),
          publish: async (_id, state, extra) => {
            if (extra?.message === "halfway" || extra?.bytesTotal !== undefined)
              throw new Error("Reached the max retries per request limit");
            base.events.push({ state, message: extra?.message });
          },
        }),
      });
      expect(await h.run()).toBe("done");
      await new Promise((resolve) => setTimeout(resolve, 20));
      expect(unhandled).toEqual([]);
      expect(logs.filter((line) => line.startsWith("progress write failed"))).toEqual([
        "progress write failed: Reached the max retries per request limit",
        "progress write failed: Reached the max retries per request limit",
      ]);
    } finally {
      process.off("unhandledRejection", record);
    }
  });
});
