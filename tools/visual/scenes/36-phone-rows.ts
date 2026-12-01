import type { Scene, Step } from "../scene.ts";
import { profiles } from "./06-settings.ts";

const ADDED = "section[aria-labelledby=profiles-h] li:has(.big.danger)";

const profileRows = (name: string, widths: (390 | 1440)[], checks: Step[]): Scene => ({
  name,
  route: "/printers",
  ready: "h1",
  visits: ["/settings"],
  widths,
  fullPage: false,
  record: true,
  steps: [
    { fulfill: "**/api/catalog/profiles", method: "GET", status: 200, json: profiles },
    { follow: "/settings" },
    { waitFor: `${ADDED} .facts` },
    { scroll: `${ADDED}` },
    { wait: 500 },
    ...checks,
    { wait: 600 },
  ],
});

const jobPage = (name: string, widths: (390 | 1440)[], checks: Step[]): Scene => ({
  name,
  route: "/jobs/seed-canceled",
  ready: "h1#job-title",
  widths,
  fullPage: false,
  record: true,
  steps: [{ waitFor: "main .receipt" }, { wait: 600 }, ...checks, { wait: 600 }],
});

export const scenes: Scene[] = [
  profileRows(
    "settings-rows-phone",
    [390],
    [
      { lines: `${ADDED} .facts`, max: 1 },
      { above: `${ADDED} .t b`, of: `${ADDED} .tag` },
      { above: `${ADDED} .facts`, of: `${ADDED} .big.danger` },
      { inside: `${ADDED} .big.danger`, of: ADDED },
    ],
  ),
  profileRows("settings-rows-wide", [1440], [{ sameLine: [`${ADDED} .t b`, `${ADDED} .tag`] }]),
  jobPage(
    "job-page-phone",
    [390],
    [
      { onscreen: "main .receipt" },
      { computed: "main .mat", property: "height", matches: "^180px$" },
    ],
  ),
  jobPage("job-page-wide", [1440], [{ onscreen: "main .receipt" }]),
];
