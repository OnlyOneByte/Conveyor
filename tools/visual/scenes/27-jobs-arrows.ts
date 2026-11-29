import type { Scene, Step } from "../scene.ts";

const SWITCH = "button[role=switch]:has-text('Single-key shortcuts')";

const settled = (id: string, state: string, gridX: number, minute: number) => ({
  id,
  request: {
    generator: { id: "gridfinity", params: { gridX, gridY: 2, heightUnits: 6 } },
    printerId: "elegoo-1",
    profileId: "orca/klipper-pla-0.2",
  },
  state,
  ...(state === "failed" ? { error: { stage: "transport", reason: "printer unreachable" } } : {}),
  createdAt: Date.UTC(2026, 0, 1, 11, minute),
  updatedAt: Date.UTC(2026, 0, 1, 12, minute),
});

const JOBS = [
  settled("arrow-done", "done", 2, 30),
  settled("arrow-canceled", "canceled", 3, 20),
  settled("arrow-failed", "failed", 1, 10),
];

const row = (id: string) => `main a.row[data-id='${id}']`;

const moves: [string, string][] = [
  ["ArrowDown", "arrow-canceled"],
  ["ArrowDown", "arrow-failed"],
  ["ArrowDown", "arrow-failed"],
  ["End", "arrow-failed"],
  ["Home", "arrow-done"],
  ["j", "arrow-done"],
];

const walk: Step[] = moves.flatMap(([key, id]): Step[] => [
  { press: key },
  { wait: 400 },
  { waitFor: `${row(id)}:focus`, timeout: 3000 },
]);

export const scenes: Scene[] = [
  {
    name: "jobs-arrows-keys-off",
    route: "/settings",
    visits: ["/jobs"],
    ready: "main h1",
    widths: [1440, 390],
    fullPage: false,
    record: true,
    steps: [
      { fulfill: "**/api/jobs/active", status: 200, json: [] },
      { fulfill: "**/api/jobs-history?*", status: 200, json: JOBS },
      {
        fulfill: "**/api/jobs-history/counts*",
        status: 200,
        json: { done: 1, failed: 1, canceled: 1 },
      },
      { click: SWITCH },
      { waitFor: `${SWITCH}[aria-checked='false']` },
      { follow: "/jobs" },
      { waitFor: row("arrow-failed") },
      { tabTo: row("arrow-done") },
      { wait: 400 },
      ...walk,
    ],
  },
];
