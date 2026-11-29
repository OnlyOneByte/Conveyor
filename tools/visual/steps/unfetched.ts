import { readFileSync } from "node:fs";
import { join } from "node:path";
import { closure, parseManifest } from "../../../scripts/checks/bundle/measure.ts";
import { type StepRunner, wrongKind } from "../step.ts";
import { lazyChunks } from "./lazy.ts";

declare module "../step.ts" {
  interface StepKinds {
    unfetched: { unfetched: string; route: string; forMs?: number };
  }
}

const WATCH_MS = 3000;

export function ownChunks(root: string, route: string, module: string): string[] {
  const client = join(root, "packages/web/.svelte-kit/output/client");
  const manifest = parseManifest(readFileSync(join(client, ".vite/manifest.json"), "utf8"));
  const reach = closure(
    manifest,
    Object.keys(manifest).filter((key) => key.includes(module)),
  );
  const own = lazyChunks(root, route).filter((file) => reach.has(file));
  if (own.length === 0)
    throw new Error(`unfetched: ${route} loads no chunk of its own for ${module}`);
  return own;
}

export const step: StepRunner = {
  kind: "unfetched",
  run: async (page, step, _warnings, { root }) => {
    if (!("unfetched" in step)) throw wrongKind("unfetched", step);
    const own = ownChunks(root, step.route, step.unfetched);
    const fetched: string[] = [];
    const watch = (request: { url(): string }) => {
      const hit = own.find((file) => request.url().endsWith(`/${file}`));
      if (hit) fetched.push(hit);
    };
    page.on("request", watch);
    try {
      await page.reload({ waitUntil: "load" });
      await page.waitForTimeout(step.forMs ?? WATCH_MS);
    } finally {
      page.off("request", watch);
    }
    if (fetched.length > 0)
      throw new Error(
        `unfetched: ${step.unfetched} was fetched: ${[...new Set(fetched)].join(", ")}`,
      );
  },
};
