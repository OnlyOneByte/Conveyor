import type { Scene, Step } from "../scene.ts";

const HOUR = 3_600_000;
const START = Date.UTC(2026, 0, 1, 12, 0);
const OLDER = "**/api/jobs-history?*before=*";
const BUTTON = "main button.older";

const entry = (id: string, at: number) => ({
  id,
  request: {
    generator: { id: "gridfinity", params: { gridX: 2, gridY: 2, heightUnits: 3 } },
    printerId: "elegoo-1",
    profileId: "orca/klipper-pla-0.2",
  },
  state: "done",
  createdAt: at - HOUR,
  updatedAt: at,
});

const page = (prefix: string, from: number, count: number) =>
  Array.from({ length: count }, (_, i) => entry(`${prefix}-${i}`, from - i * HOUR));

const fullList: Step[] = [
  { fulfill: "**/api/jobs/active", status: 200, json: [] },
  { fulfill: "**/api/jobs-history?*", status: 200, json: page("recent", START, 50) },
  { stall: OLDER, status: 200, json: page("older", START - 50 * HOUR, 3) },
  { click: ".pill >> text=Printed" },
  { click: ".pill >> text=All" },
  { waitFor: `${BUTTON} >> text=Show older jobs` },
];

const olderBusy = (name: string, widths: (390 | 1440)[]): Scene => ({
  name,
  route: "/jobs",
  ready: "h1",
  widths,
  fullPage: false,
  record: true,
  steps: [
    ...fullList,
    { scroll: BUTTON },
    { wait: 500 },
    { click: BUTTON },
    { waitFor: `${BUTTON}[aria-busy="true"] >> text=Loading older jobs…` },
    { click: BUTTON },
    { wait: 800 },
    { release: OLDER },
    { waitFor: "main [data-id='older-2']" },
    { absent: BUTTON },
    { waitFor: "[aria-live=polite] >> text=Showing 3 older jobs." },
    { waitFor: "main [data-id='older-0']:focus" },
    { wait: 600 },
  ],
});

export const scenes: Scene[] = [
  olderBusy("jobs-older-busy-wide", [1440]),
  olderBusy("jobs-older-busy-phone", [390]),
];
