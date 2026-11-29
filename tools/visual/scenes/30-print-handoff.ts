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
    { computed: "button.print.sent", property: "animation-name", matches: "land" },
    { waitFor: ".handoff[aria-hidden=true]" },
    { waitFor: "[data-belt-in].arrived" },
    { absent: ".handoff" },
    { waitFor: LAST },
    { computed: ".dock p.last", property: "animation-name", matches: "rise" },
    { wait: 1200 },
  ],
});

export const scenes: Scene[] = [
  handoff("print-handoff-wide", 1440),
  handoff("print-handoff-phone", 390),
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
