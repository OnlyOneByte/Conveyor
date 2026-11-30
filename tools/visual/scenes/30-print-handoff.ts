import type { Scene, Step } from "../scene.ts";

const job = (jobId: string) => ({
  jobId,
  state: "queued",
  at: 1,
  generator: { id: "gridfinity", params: { gridX: 2, gridY: 3, heightUnits: 6 } },
  printerId: "elegoo-1",
  profileId: "orca/klipper-pla-0.2",
  createdAt: 1,
});

const LAST = ".dock p.last[role=status] >> text=now on the belt";

function send(name: string): Step[] {
  const queued = job(`scene-${name}`);
  return [
    { wait: 600 },
    { fulfill: "**/api/jobs", method: "POST", status: 202, json: { jobId: queued.jobId } },
    { fulfill: `**/api/jobs/${queued.jobId}`, status: 200, json: queued },
    { fulfill: "**/api/jobs/active", status: 200, json: [queued] },
    { click: "button.print" },
  ];
}

const handoff = (name: string, width: 390 | 1440): Scene => ({
  name,
  route: "/",
  ready: "text=How big?",
  widths: [width],
  fullPage: false,
  record: true,
  steps: [
    ...send(name),
    { waitFor: "button.print.sent:focus >> text=Sent ✓" },
    { computed: "button.print.sent", property: "animation-name", matches: "pop" },
    { computed: "button.print", property: "transition-property", matches: "^(none|all)$" },
    { computed: "button.print", property: "transition-duration", matches: "^0s$" },
    { waitFor: ".handoff[aria-hidden=true]" },
    { waitFor: "[data-belt-in].arrived" },
    { absent: ".handoff" },
    { waitFor: LAST },
    { computed: ".dock p.last", property: "animation-name", matches: "rise" },
    { wait: 1200 },
  ],
});

const again = job("scene-print-handoff-again");

export const scenes: Scene[] = [
  handoff("print-handoff-wide", 1440),
  handoff("print-handoff-phone", 390),
  {
    name: "print-handoff-twice",
    route: "/",
    ready: "text=How big?",
    widths: [1440],
    fullPage: false,
    steps: [
      ...send("print-handoff-twice"),
      { waitFor: "[data-belt-in].arrived" },
      { absent: ".handoff" },
      { fulfill: "**/api/jobs", method: "POST", status: 202, json: { jobId: again.jobId } },
      { fulfill: `**/api/jobs/${again.jobId}`, status: 200, json: again },
      { waitFor: "button.print.sent >> text=Sent ✓" },
      { click: "button.print" },
      { waitFor: `.dock p.last a[href='/jobs/${again.jobId}']` },
      { waitFor: ".handoff[aria-hidden=true]" },
      { wait: 1200 },
      { absent: ".handoff" },
    ],
  },
  {
    name: "print-handoff-reduced",
    route: "/",
    ready: "text=How big?",
    widths: [1440, 390],
    fullPage: false,
    reducedMotion: true,
    steps: [
      ...send("print-handoff-reduced"),
      { waitFor: "button.print.sent:focus >> text=Sent ✓" },
      { waitFor: LAST },
      { absent: ".handoff" },
      { absent: "[data-belt-in].arrived" },
      { wait: 300 },
    ],
  },
];
