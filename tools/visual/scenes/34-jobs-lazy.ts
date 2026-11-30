import type { Scene, Step } from "../scene.ts";

const ROUTE = "/jobs";
const NOTE = "a.row .note >> text=Note: The printer's status updates didn't end cleanly.";
const PROMPT = "dialog[open] >> text=It stops where it is";
const LOADING = "[data-loading='Loading jobs']";

const onBelt: Step = {
  fulfill: "**/api/jobs/active",
  status: 200,
  json: [
    {
      jobId: "on-belt",
      state: "printing",
      at: Date.UTC(2026, 0, 1, 12, 30),
      progress: 0.4,
      printerId: "elegoo-1",
      profileId: "orca/klipper-pla-0.2",
      generator: { id: "gridfinity", params: { gridX: 2, gridY: 2, heightUnits: 3 } },
      createdAt: Date.UTC(2026, 0, 1, 12, 30),
    },
  ],
};

export const scenes: Scene[] = [
  {
    name: "jobs-cancel-prompt",
    route: ROUTE,
    ready: "[data-id]",
    widths: [1440],
    fullPage: false,
    steps: [
      onBelt,
      { waitFor: "[data-id='on-belt']", timeout: 8000 },
      { settled: "section.jobs" },
      { press: "c" },
      { waitFor: PROMPT },
      { press: "Escape" },
      { absent: "dialog[open]" },
      { settled: "section.jobs" },
      { press: "c" },
      { waitFor: PROMPT },
      { click: "dialog[open] button >> text=Keep it" },
      { absent: "dialog[open]" },
    ],
  },
  {
    name: "jobs-lazy-words",
    route: ROUTE,
    ready: "header",
    widths: [1440],
    fullPage: false,
    steps: [
      { lazy: ROUTE },
      { waitFor: LOADING },
      { absent: "a.row" },
      { release: ROUTE },
      { click: ".pill >> text=Failed" },
      { waitFor: NOTE },
    ],
  },
  {
    name: "jobs-lazy-down",
    route: ROUTE,
    ready: "header",
    widths: [1440, 390],
    fullPage: false,
    steps: [
      onBelt,
      { lazy: ROUTE, fail: true },
      { waitFor: "[data-id='on-belt']", timeout: 8000 },
      { click: ".pill >> text=Failed" },
      { waitFor: "a.row.s-failed" },
      { absent: "a.row .note" },
    ],
  },
  {
    name: "jobs-lazy-recover",
    route: ROUTE,
    ready: "header",
    widths: [1440, 390],
    fullPage: false,
    steps: [
      { lazy: ROUTE, fail: true },
      { click: ".pill >> text=Failed" },
      { waitFor: "a.row.s-failed" },
      { absent: "a.row .note" },
      { absent: "a.row .why" },
      { reconnect: ROUTE },
      { waitFor: NOTE, timeout: 8000 },
      { waitFor: "a.row.s-failed .why" },
    ],
  },
  {
    name: "jobs-lazy-hang",
    route: ROUTE,
    ready: "header",
    widths: [1440],
    fullPage: false,
    steps: [
      { lazy: ROUTE },
      { waitFor: LOADING },
      { waitFor: "a.row", timeout: 14000 },
      { absent: LOADING },
      { click: ".pill >> text=Failed" },
      { waitFor: "a.row.s-failed" },
      { absent: "a.row .note" },
      { release: ROUTE },
      { waitFor: NOTE, timeout: 8000 },
    ],
  },
];
