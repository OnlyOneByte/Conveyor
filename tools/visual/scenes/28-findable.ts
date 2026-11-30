import type { Scene } from "../scene.ts";

const ID = "named-details";

const failed = {
  id: ID,
  request: {
    generator: { id: "gridfinity", params: { gridX: 1, gridY: 1, heightUnits: 3 } },
    printerId: "elegoo-1",
    profileId: "orca/klipper-pla-0.2",
  },
  state: "failed",
  stage: "transport",
  error: { stage: "transport", reason: "printer refused the upload: code 7" },
  notes: "work dir not removed: /data/jobs/named-details is busy",
  createdAt: Date.UTC(2026, 0, 1, 12, 0),
  updatedAt: Date.UTC(2026, 0, 1, 12, 5),
};

const SETTINGS_TAB = "nav.tabs:visible a[href='/settings']";
const ONLY_SETTINGS = [
  { waitFor: `${SETTINGS_TAB}[aria-current='page']` },
  { absent: "nav.tabs a[aria-current='page']:not([href='/settings'])" },
];

export const scenes: Scene[] = [
  {
    name: "receipt-named-details",
    route: "/jobs",
    visits: [`/jobs/${ID}`],
    ready: "h1",
    widths: [1440, 390],
    steps: [
      { fulfill: "**/api/jobs/active", status: 200, json: [] },
      { fulfill: "**/api/jobs-history?*", status: 200, json: [failed] },
      {
        fulfill: "**/api/jobs-history/counts*",
        status: 200,
        json: { done: 0, failed: 1, canceled: 0 },
      },
      { fulfill: `**/api/jobs-history/${ID}`, status: 200, json: failed },
      { follow: `/jobs/${ID}` },
      { waitFor: "section.note summary >> text=Note details" },
      { waitFor: "main summary >> text=Technical details" },
      { absent: "main summary:text-is('Details')" },
      { scroll: "main summary:has-text('Technical details')" },
      { wait: 600 },
    ],
  },
  {
    name: "settings-from-search",
    route: "/jobs",
    visits: ["/settings"],
    ready: "h1",
    widths: [1440, 390],
    fullPage: false,
    steps: [
      { wait: 1200 },
      { click: "header button:has-text('Search')" },
      { type: "dialog[open] input", text: "settings" },
      { waitFor: "dialog[open] >> text=Go to Settings" },
      { press: "Enter" },
      { waitFor: "main h1 >> text=Settings" },
      ...ONLY_SETTINGS,
      { wait: 400 },
    ],
  },
  {
    name: "settings-from-nav",
    route: "/",
    visits: ["/settings"],
    ready: "text=How big?",
    widths: [1440, 390],
    fullPage: false,
    steps: [
      { absent: `${SETTINGS_TAB}[aria-current]` },
      { click: SETTINGS_TAB },
      { waitFor: "main h1 >> text=Settings" },
      ...ONLY_SETTINGS,
      { wait: 400 },
    ],
  },
];
