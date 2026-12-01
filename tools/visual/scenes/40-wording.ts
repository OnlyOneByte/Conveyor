import type { Scene } from "../scene.ts";

export const scenes: Scene[] = [
  {
    name: "make-dock-change-phone",
    route: "/",
    ready: "text=How big?",
    widths: [390],
    fullPage: false,
    steps: [
      { waitFor: ".dock .go >> text=Change" },
      { sameLine: [".dock .go", ".dock .detail"] },
      { lines: ".dock .go", max: 1 },
    ],
  },
  {
    name: "job-page-units",
    route: "/jobs/seed-canceled",
    ready: "main h1",
    widths: [1440],
    fullPage: false,
    steps: [
      { waitFor: "main >> text=3u · 126 mm" },
      { absent: "main :text-matches('[0-9] u · ')" },
    ],
  },
];
