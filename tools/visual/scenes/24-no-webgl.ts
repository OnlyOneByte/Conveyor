import type { Scene } from "../scene.ts";

const NOTE = "text=The 3D preview needs WebGL, which this browser has turned off.";
const STOPPED = "The 3D preview couldn't start in this browser.";
const SHOWN = `.placeholder >> text=${STOPPED}`;
const SAID = `[aria-live=polite] >> text=${STOPPED}`;
const OLD = ".placeholder >> text=This browser's WebGL is too old for the 3D preview.";

export const scenes: Scene[] = [
  {
    name: "make-no-webgl",
    route: "/",
    ready: "header",
    widths: [1440, 390],
    fullPage: false,
    steps: [
      { noWebgl: true },
      { unfetched: "ViewportCanvas", route: "/" },
      { waitFor: "h1 >> text=What are we making?" },
      { waitFor: NOTE },
      { absent: "canvas" },
      { absent: "text=Error 500" },
      { click: "role=tab[name='Upload STL']" },
      { waitFor: "text=Which file?" },
      { click: "role=tab[name='Gridfinity Bin']" },
      { waitFor: "text=How big?" },
      { waitFor: "main button[type=submit] >> text=Print" },
      { waitFor: NOTE },
      { wait: 400 },
    ],
  },
  {
    name: "make-renderer-fails",
    route: "/",
    ready: "header",
    widths: [1440, 390],
    fullPage: false,
    steps: [
      { noWebgl: "after-probe" },
      { waitFor: "h1 >> text=What are we making?" },
      { waitFor: SHOWN },
      { waitFor: SAID },
      { absent: NOTE },
      { absent: "text=Error 500" },
      { waitFor: "text=How big?" },
      { waitFor: "main button[type=submit] >> text=Print" },
      { wait: 400 },
    ],
  },
  {
    name: "job-renderer-fails",
    route: "/jobs/seed-printed",
    ready: "main h1",
    widths: [1440, 390],
    fullPage: false,
    steps: [
      { noWebgl: "after-probe" },
      { waitFor: "main h1" },
      { waitFor: SHOWN },
      { waitFor: SAID },
      { absent: NOTE },
      { absent: "text=Error 500" },
      { wait: 400 },
    ],
  },
  {
    name: "make-old-webgl",
    route: "/",
    ready: "header",
    widths: [1440, 390],
    fullPage: false,
    steps: [
      { noWebgl: "webgl1" },
      { unfetched: "ViewportCanvas", route: "/" },
      { waitFor: "h1 >> text=What are we making?" },
      { waitFor: OLD },
      { absent: NOTE },
      { absent: "canvas" },
      { absent: "text=Error 500" },
      { waitFor: "text=How big?" },
      { waitFor: "main button[type=submit] >> text=Print" },
      { wait: 400 },
    ],
  },
  {
    name: "job-old-webgl",
    route: "/jobs/seed-printed",
    ready: "main h1",
    widths: [1440, 390],
    fullPage: false,
    steps: [
      { noWebgl: "webgl1" },
      { waitFor: "main h1" },
      { waitFor: OLD },
      { absent: NOTE },
      { absent: "canvas" },
      { absent: "text=Error 500" },
      { wait: 400 },
    ],
  },
];
