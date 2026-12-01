import type { Scene, Step } from "../scene.ts";
import { dialog } from "./13-printers.ts";

const PRINTERS = "**/api/catalog/printers";
const BELT = "main .state.empty.belt";
const LIST = "main .lands [data-id='first-job']";
const mk4 = {
  id: "mk4",
  transportId: "moonraker",
  name: "MK4",
  address: "10.0.0.9",
  hasSecrets: false,
};
const field = (name: string) => `${dialog} >> role=textbox[name="${name}"s]`;

const noJobs: Step[] = [
  { fulfill: "**/api/jobs/active", status: 200, json: [] },
  { fulfill: "**/api/jobs-history?*", status: 200, json: [] },
  { fulfill: "**/api/jobs-history/counts", status: 200, json: { done: 0, failed: 0, canceled: 0 } },
  { reload: true },
  { waitFor: `${BELT} >> text=No jobs yet` },
];

const firstJob = {
  jobId: "first-job",
  state: "printing",
  at: Date.UTC(2026, 0, 1, 12, 30),
  progress: 0.2,
  printerId: "elegoo-1",
  profileId: "orca/klipper-pla-0.2",
  generator: { id: "gridfinity", params: { gridX: 2, gridY: 2, heightUnits: 3 } },
  createdAt: Date.UTC(2026, 0, 1, 12, 30),
};

const jobArrives = (name: string, widths: (390 | 1440)[]): Scene => ({
  name,
  route: "/jobs",
  ready: "h1",
  widths,
  fullPage: false,
  record: true,
  steps: [
    ...noJobs,
    { wait: 1200 },
    { fulfill: "**/api/jobs/active", status: 200, json: [firstJob] },
    { waitFor: LIST, timeout: 8000 },
    { computed: "main .lands", property: "animation-name", matches: "^land$" },
    { absent: "main .state.empty" },
    { wait: 900 },
  ],
});

const printerLands = (name: string, widths: (390 | 1440)[]): Scene => ({
  name,
  route: "/settings",
  ready: "h1",
  visits: ["/printers"],
  widths,
  fullPage: false,
  record: true,
  steps: [
    { fulfill: PRINTERS, method: "GET", status: 200, json: [] },
    { follow: "/printers" },
    { waitFor: "main .state.empty.printer" },
    { wait: 600 },
    { click: "main .state button >> text=Add a printer" },
    { waitFor: `${dialog} >> text=Printer software` },
    { type: field("Name"), text: "MK4" },
    { type: field("Address"), text: "10.0.0.9" },
    { fulfill: PRINTERS, method: "PUT", status: 200, json: { ok: true } },
    { fulfill: PRINTERS, method: "GET", status: 200, json: [mk4] },
    { click: `${dialog} button[type=submit]` },
    { waitFor: "main ul.lands[aria-label=Printers] li" },
    { computed: "main ul.lands", property: "animation-name", matches: "^land$" },
    { wait: 900 },
  ],
});

export const scenes: Scene[] = [
  {
    name: "jobs-empty-belt",
    route: "/jobs",
    ready: "h1",
    steps: [
      ...noJobs,
      { computed: BELT, pseudo: "::before", property: "animation-name", matches: "creep$" },
      {
        computed: BELT,
        pseudo: "::before",
        property: "animation-play-state",
        matches: "^running$",
      },
      {
        computed: BELT,
        pseudo: "::before",
        property: "animation-iteration-count",
        matches: "^6$",
      },
      { wait: 300 },
    ],
  },
  {
    name: "jobs-empty-belt-reduced",
    route: "/jobs",
    ready: "h1",
    widths: [1440],
    fullPage: false,
    reducedMotion: true,
    steps: [
      ...noJobs,
      { computed: BELT, pseudo: "::before", property: "animation-name", matches: "^none$" },
      { still: "main .state.empty", ms: 600 },
    ],
  },
  {
    name: "jobs-filter-resets-landing",
    route: "/jobs",
    ready: "h1",
    widths: [1440],
    fullPage: false,
    steps: [
      ...noJobs,
      { absent: "main .pills" },
      { fulfill: "**/api/jobs/active", status: 200, json: [firstJob] },
      { waitFor: LIST, timeout: 8000 },
      { waitFor: "main .pills" },
      { click: ".pill >> text=Printed" },
      { waitFor: "main .state.empty:not(.belt)" },
      { click: ".pill >> text=All" },
      { waitFor: "main .enter [data-id='first-job']" },
      { absent: "main .lands" },
    ],
  },
  jobArrives("jobs-first-arrives-wide", [1440]),
  jobArrives("jobs-first-arrives-phone", [390]),
  printerLands("printers-first-lands-wide", [1440]),
  printerLands("printers-first-lands-phone", [390]),
  {
    name: "first-load-enter",
    route: "/",
    ready: "text=How big?",
    widths: [1440],
    fullPage: false,
    steps: [
      { computed: ".make .fields", property: "animation-name", matches: "^enter$" },
      { computed: ".make .mat", property: "animation-name", matches: "^enter$" },
      { follow: "/printers" },
      { waitFor: "main ul.enter[aria-label=Printers] li" },
      { absent: "main ul.lands" },
      { follow: "/jobs" },
      { waitFor: "main .enter [data-id]" },
      { absent: "main .lands" },
    ],
  },
];
