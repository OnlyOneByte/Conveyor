import type { Scene, Step } from "../scene.ts";

const SWITCH = "button[role=switch]:has-text('Single-key shortcuts')";

const moves: [string, string][] = [
  ["ArrowDown", "canceled"],
  ["ArrowDown", "failed"],
  ["ArrowDown", "failed"],
  ["Home", "done"],
  ["End", "failed"],
  ["j", "failed"],
];

const walk: Step[] = moves.flatMap(([key, state]): Step[] => [
  { press: key },
  { waitFor: `main a.row.s-${state}:focus`, timeout: 3000 },
  { wait: 400 },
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
      { click: SWITCH },
      { waitFor: `${SWITCH}[aria-checked='false']` },
      { follow: "/jobs" },
      { waitFor: "main a.row.s-failed" },
      { tabTo: "main a.row.s-done" },
      { wait: 400 },
      ...walk,
    ],
  },
];
