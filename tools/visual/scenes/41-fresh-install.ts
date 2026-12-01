import type { Scene, Step } from "../scene.ts";

const empty: Step[] = [
  { fulfill: "**/api/catalog/printers", method: "GET", status: 200, json: [] },
  { fulfill: "**/api/jobs/active", status: 200, json: [] },
  { fulfill: "**/api/jobs/needs-you", method: "GET", status: 200, json: [] },
  { fulfill: "**/api/jobs-history?*", status: 200, json: [] },
  {
    fulfill: "**/api/jobs-history/counts*",
    status: 200,
    json: { done: 0, failed: 0, canceled: 0 },
  },
  { reload: true },
];

const fresh = (name: string, route: string, widths: (390 | 1440)[], checks: Step[]): Scene => ({
  name,
  route,
  ready: "h1",
  widths,
  fullPage: false,
  steps: [...empty, ...checks, { wait: 400 }],
});

export const scenes: Scene[] = [
  fresh(
    "fresh-install-make-wide",
    "/",
    [1440],
    [
      { waitFor: "#make-where .state >> text=Add your first printer" },
      { waitFor: ".belt .slot >> text=Finished" },
      { absent: ".belt .slot.done" },
      { absent: ".belt >> text=Needs you" },
    ],
  ),
  fresh(
    "fresh-install-make-phone",
    "/",
    [390],
    [
      { waitFor: "#make-where .state >> text=Add your first printer" },
      { click: ".mobile .exp" },
      { waitFor: ".mobile .bins .done.zero >> text=Finished" },
    ],
  ),
  fresh(
    "fresh-install-jobs",
    "/jobs",
    [1440],
    [
      { waitFor: "main >> text=No jobs yet" },
      { absent: "main .pills" },
      { waitFor: "section.bar .seg >> text=Finished" },
      { absent: "section.bar .seg.good" },
      { absent: "section.bar >> text=Needs you" },
    ],
  ),
];
