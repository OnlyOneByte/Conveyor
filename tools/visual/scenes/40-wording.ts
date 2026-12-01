import type { Scene } from "../scene.ts";

const FAILED = "li:has(a.row.s-failed)";

const retryRow = (name: string, widths: (390 | 1440)[]): Scene => ({
  name,
  route: "/jobs",
  ready: "[data-id]",
  widths,
  fullPage: false,
  record: true,
  steps: [
    { fulfill: "**/api/jobs", method: "POST", status: 202, json: { jobId: "scene-retried" } },
    { click: ".pill >> text=Failed" },
    { waitFor: `${FAILED} button.again[aria-label='Retry Bin 1×1 · 3u'] >> text=Retry` },
    { inside: `${FAILED} .again`, of: `${FAILED} a.row` },
    { tabTo: "a.row.s-failed" },
    { press: "Tab" },
    { waitFor: `${FAILED} .again:focus` },
    { wait: 500 },
    { press: "Enter" },
    { waitFor: "[aria-live=polite] >> text=Retrying Bin 1×1 · 3u." },
    { wait: 700 },
  ],
});

export const scenes: Scene[] = [
  {
    name: "make-dock-change-phone",
    route: "/",
    ready: "text=How big?",
    widths: [390],
    fullPage: false,
    steps: [
      { waitFor: ".dock .go >> text=Change" },
      { sameLine: [".dock .go", ".dock .detail"] },
      { lines: ".dock .go", max: 1 },
    ],
  },
  {
    name: "job-page-units",
    route: "/jobs/seed-canceled",
    ready: "main h1",
    widths: [1440],
    fullPage: false,
    steps: [
      { waitFor: "main >> text=3u · 126 mm" },
      { absent: "main :text-matches('[0-9] u · ')" },
    ],
  },
  retryRow("jobs-failed-retry-wide", [1440]),
  retryRow("jobs-failed-retry-phone", [390]),
];
