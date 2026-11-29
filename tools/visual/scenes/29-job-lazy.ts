import type { Scene } from "../scene.ts";

const ROUTE = "/jobs/seed-printed";
const PATTERN = "/jobs/[id]";
const LOADING = "[data-loading='Loading the job']";
const TITLE = "h1#job-title";
const DOWN = "[role=alert] >> text=/This page didn't finish loading\\. Check your connection/";
const AGAIN = "main button >> text=Try again";

export const scenes: Scene[] = [
  {
    name: "job-page-lazy",
    route: ROUTE,
    ready: "header",
    widths: [1440, 390],
    fullPage: false,
    steps: [
      { lazy: PATTERN },
      { waitFor: LOADING },
      { absent: TITLE },
      { wait: 400 },
      { release: PATTERN },
      { waitFor: `${TITLE} >> text=Gridfinity` },
      { waitFor: "main >> text=Print again" },
      { absent: LOADING },
      { wait: 400 },
    ],
  },
  {
    name: "job-page-down-card",
    route: ROUTE,
    ready: "header",
    widths: [1440, 390],
    fullPage: false,
    steps: [{ lazy: PATTERN, fail: true }, { waitFor: DOWN }, { named: AGAIN }, { wait: 400 }],
  },
  {
    name: "job-page-down",
    route: ROUTE,
    ready: "header",
    widths: [1440, 390],
    fullPage: false,
    steps: [
      { lazy: PATTERN, fail: true },
      { waitFor: DOWN },
      { waitFor: "h1 >> text=Can't load this job" },
      { named: AGAIN },
      { absent: "main >> text=Conveyor didn't answer" },
      { absent: "main >> text=Print again" },
      { reconnect: PATTERN },
      { click: AGAIN },
      { waitFor: "main >> text=Print again" },
      { absent: "[role=alert]" },
      { wait: 400 },
    ],
  },
];
