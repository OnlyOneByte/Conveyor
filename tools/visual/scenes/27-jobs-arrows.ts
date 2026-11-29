import type { Scene, Step } from "../scene.ts";

const SWITCH = "button[role=switch]:has-text('Single-key shortcuts')";

const moves: [string, string][] = [
  ["ArrowDown", "canceled"],
  ["ArrowDown", "failed"],
  ["ArrowDown", "failed"],
  ["End", "failed"],
  ["Home", "done"],
  ["j", "done"],
];

const walk: Step[] = moves.flatMap(([key, state]): Step[] => [
  { press: key },
  { wait: 400 },
  { waitFor: `main a.row.s-${state}:focus`, timeout: 3000 },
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
