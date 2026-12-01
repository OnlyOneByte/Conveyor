import { expect, spyOn, test } from "bun:test";
import * as fs from "node:fs";
import { join } from "node:path";
import {
  entriesFor,
  landsElsewhere,
  pageDirFor,
  pageDirs,
  scenePaths,
  selectScenes,
} from "./affected.ts";
import { scenes } from "./scenes.ts";

const root = join(import.meta.dir, "../..");
const pick = (...changed: string[]) => selectScenes(root, changed, scenes);
const named = (...changed: string[]) => {
  const s = pick(...changed);
  return s.all ? "all" : s.scenes;
};

test("a scene's pages are its route, its follows, its Back/Forward landings and its visits", () => {
  const find = (name: string) => scenes.find((s) => s.name === name);
  const forward = find("print-forward");
  const retry = find("retry-link");
  if (!forward || !retry) throw new Error("scenes renamed");
  expect(scenePaths(forward)).toEqual(["/jobs", "/", "/jobs/scene-forward"]);
  expect(scenePaths(retry)).toEqual(["/jobs/seed-failed", "/", "/jobs/seed-printed"]);
});

test("routes map to page folders, a fixed folder before a parameter", () => {
  const dirs = ["", "history", "history/[jobId]", "jobs/[id]", "primitives", "primitives/track"];
  expect(pageDirFor(dirs, "/")).toBe("");
  expect(pageDirFor(dirs, "/history/seed-failed")).toBe("history/[jobId]");
  expect(pageDirFor(dirs, "/primitives/track")).toBe("primitives/track");
  expect(pageDirFor(dirs, "/no-such-page")).toBeNull();
  expect(entriesFor(null)).toContain("packages/web/src/routes/+error.svelte");
  expect(entriesFor("jobs/[id]")).toContain("packages/web/src/routes/+layout.svelte");
  expect(pageDirs(root)).toContain("history/[jobId]");
});

test("a scene lands only on its own pages", () => {
  const detail = scenes.find((s) => s.name === "job-detail");
  const forward = scenes.find((s) => s.name === "print-forward");
  if (!detail || !forward) throw new Error("scenes renamed");
  const dirs = pageDirs(root);
  expect(landsElsewhere(dirs, detail, "/jobs/seed-canceled")).toBe(false);
  expect(landsElsewhere(dirs, detail, "/settings")).toBe(true);
  expect(landsElsewhere(dirs, forward, "/jobs/any-new-id")).toBe(false);
});

test("one page's change captures only the scenes that reach it", () => {
  expect(named("packages/web/src/routes/settings/+page.svelte")).toEqual([
    "printer-answering",
    "settings",
    "settings-add",
    "settings-delete",
    "settings-delete-focus-next",
    "settings-delete-focus-middle",
    "settings-delete-focus-previous",
    "settings-delete-focus-plain",
    "settings-delete-focus-empty",
    "belt-region",
    "receipt-held",
    "receipt-held-again",
    "printers-hold",
    "printers-hold-details",
    "printers-hold-confirm",
    "printers",
    "printers-keys",
    "printers-add-invalid",
    "printers-add",
    "printers-touch",
    "printers-delete",
    "offline-nav",
    "printers-clear-secrets",
    "printers-clear-secrets-keep",
    "printers-clear-secrets-confirm",
    "printers-clear-secrets-double",
    "printers-clear-secrets-keyboard",
    "printers-clear-secrets-reset",
    "printers-clear-secrets-fails",
    "printers-edit-secrets",
    "printers-address-reentry",
    "printers-save-fails",
    "printers-hostname-focus",
    "first-run-make",
    "first-run-add",
    "first-run-dock",
    "first-run-printers",
    "first-run-printers-save",
    "first-run-save-twice",
    "first-run-limited",
    "loading-make",
    "loading-job",
    "loading-printers",
    "loading-settings",
    "loading-job-failed",
    "loading-printers-add",
    "long-printer-dock",
    "long-printer-dock-word",
    "long-printer-card",
    "print-at-many",
    "print-at-rerun",
    "print-at-many-narrow",
    "print-at-few",
    "print-at-word",
    "touch-steppers",
    "motion-dialog-toast",
    "printers-down",
    "printers-down-retry",
    "queued-held",
    "queued-free",
    "jobs-arrows-keys-off",
    "settings-from-search",
    "settings-from-nav",
    "printer-back-wide",
    "printer-back-phone",
    "printer-gone",
    "printer-both",
    "printer-back-revisit",
    "printer-back-reduced",
    "printers-first-lands-wide",
    "printers-first-lands-phone",
    "settings-rows-phone",
    "settings-rows-wide",
    "settings-long-name-phone",
    "settings-long-name-wide",
    "printers-health-wide",
    "printers-health-phone",
    "printers-long-address-wide",
    "printers-long-address-phone",
    "printers-software-error",
  ]);
  const receipt = named("packages/web/src/lib/components/JobReceipt.svelte");
  expect(receipt).toContain("receipt-printed");
  expect(receipt).toContain("print-forward");
  expect(receipt).not.toContain("settings");
  expect(receipt).toContain("job-detail");
  expect(receipt).toContain("job-detail-failed");
  const drop = named("packages/web/src/lib/components/UploadDrop.svelte");
  for (const scene of [
    "make-drop-stl-wide",
    "make-drop-stl-phone",
    "make-drop-wrong",
    "make-upload-retry",
    "make-upload-no-retry",
  ])
    expect(drop).toContain(scene);
  expect(named("packages/web/src/lib/components/PrintDock.svelte")).toContain(
    "make-dock-change-phone",
  );
  expect(receipt).toContain("job-page-units");
  expect(named("packages/web/src/lib/ui/Select.svelte")).toContain("printers-software-error");
  const row = named("packages/web/src/lib/components/JobRow.svelte");
  for (const scene of [
    "jobs-row-lands-wide",
    "jobs-row-lands-reduced",
    "jobs-failed-retry-wide",
    "jobs-failed-retry-phone",
    "jobs-retry-own-row",
    "jobs-retry-keys",
    "jobs-row-revisit",
    "jobs-row-filter",
  ])
    expect(row).toContain(scene);
  const empty = named("packages/web/src/lib/components/JobsState.svelte");
  for (const scene of ["jobs-empty-belt", "jobs-empty-belt-reduced", "jobs-first-arrives-wide"])
    expect(empty).toContain(scene);
  const jobs = named("packages/web/src/routes/jobs/+page.svelte");
  for (const scene of [
    "jobs-filter-resets-landing",
    "jobs-cancel-prompt",
    "jobs-lazy-down",
    "jobs-lazy-recover",
    "jobs-lazy-hang",
    "jobs-older-busy-wide",
    "jobs-older-busy-phone",
  ])
    expect(jobs).toContain(scene);
  const rows = named("packages/web/src/lib/components/ProfileList.svelte");
  for (const scene of ["settings-rows-phone", "settings-rows-wide", "settings-long-name-phone"])
    expect(rows).toContain(scene);
  const job = named("packages/web/src/routes/jobs/[id]/JobPage.svelte");
  for (const scene of ["job-page-phone", "job-page-wide"]) expect(job).toContain(scene);
  expect(named("packages/web/src/lib/components/JobRow.svelte")).toContain("jobs-row-names");
  const first = named("packages/web/src/lib/components/FirstPrinter.svelte");
  for (const scene of ["printers-first-lands-wide", "printers-first-lands-phone"])
    expect(first).toContain(scene);
  expect(named("packages/web/src/lib/components/NextStep.svelte")).toContain(
    "first-run-printers-save",
  );
  const make = named("packages/web/src/routes/+page.svelte");
  for (const scene of ["fresh-install-make-wide", "fresh-install-make-phone"])
    expect(make).toContain(scene);
  expect(named("packages/web/src/routes/jobs/+page.svelte")).toContain("fresh-install-jobs");
  expect(named("packages/web/src/lib/components/MakeMat.svelte")).toContain("first-load-enter");
  const card = named("packages/web/src/lib/components/PrinterCard.svelte");
  for (const scene of ["printers-health-wide", "printers-long-address-phone"])
    expect(card).toContain(scene);
  expect(named("packages/web/src/lib/job-live.test.ts", "docs/x.md")).toEqual([]);
});

test("shared styles, tooling, other packages and deleted files capture everything", () => {
  for (const changed of [
    "packages/web/src/lib/styles/tokens.css",
    "tools/visual/capture.ts",
    "packages/api/src/index.ts",
    "packages/shared/src/db/index.ts",
    "bun.lock",
    "packages/web/src/routes/gone/+page.svelte",
    "packages/web/src/app.html",
    "packages/web/src/hooks.server.ts",
    "packages/web/src/service-worker/index.ts",
  ])
    expect(pick(changed).all).toBe(true);
});

test("each selection reads each source file once, however many scenes reach it", () => {
  const reads = spyOn(fs, "readFileSync");
  const readBy = () => {
    reads.mockClear();
    pick("packages/web/src/routes/settings/+page.svelte");
    return reads.mock.calls.map(([file]) => String(file));
  };
  try {
    const first = readBy();
    expect(first.length).toBeGreaterThan(0);
    expect(first.length).toBe(new Set(first).size);
    expect(readBy().sort()).toEqual([...first].sort());
  } finally {
    reads.mockRestore();
  }
});
