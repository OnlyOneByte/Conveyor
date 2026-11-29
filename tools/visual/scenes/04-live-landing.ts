import type { Scene, Step } from "../scene.ts";
import { finish, INSTANT, LANDED } from "./04-live.ts";

function slowHistory(scene: Scene): Scene {
  const steps = scene.steps ?? [];
  const at = steps.findIndex((step) => "stays" in step);
  const glob = `**/api/jobs-history/scene-${scene.name.slice("receipt-".length)}`;
  const stall: Step = { stall: glob, status: 200, json: {} };
  return { ...scene, steps: [...steps.slice(0, at), stall, ...steps.slice(at)] };
}

export const scenes: Scene[] = [
  slowHistory(
    finish("finish-slow-history", "done", [
      { waitFor: "main .live.landed .big b >> text=Printed" },
      { waitFor: "main .pill.done.landed" },
      { release: "**/api/jobs-history/scene-finish-slow-history" },
    ]),
  ),
  finish(
    "finish-revisit",
    "done",
    [
      ...LANDED,
      { follow: "/jobs" },
      { waitFor: "main h1" },
      { history: "back" },
      { waitFor: "main .pill.done" },
      { absent: "main .pill.landed" },
      { absent: "main .live.landed" },
    ],
    { state: "printing" },
    {},
    [1440],
  ),
  {
    ...finish("finish-reduced", "done", [
      { waitFor: "main .live.landed .big b" },
      { computed: "main .live.landed .big b", property: "animation-duration", matches: INSTANT },
      { computed: "main .pill.landed", property: "animation-duration", matches: INSTANT },
    ]),
    reducedMotion: true,
  },
];
