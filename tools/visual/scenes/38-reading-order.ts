import type { Scene, Step } from "../scene.ts";

const tabs = (count: number): Step[] => Array.from({ length: count }, () => ({ press: "Tab" }));
const FAILED = "a.row.s-failed";

export const scenes: Scene[] = [
  {
    name: "tab-order-phone",
    route: "/jobs",
    ready: "[data-id]",
    widths: [390],
    fullPage: false,
    record: true,
    steps: [
      { wait: 500 },
      ...tabs(6),
      { waitFor: "main .pill:focus >> text=All" },
      { absent: "nav.tabs a:focus" },
      { tabTo: "nav.tabs.bottom a[href='/']" },
      { wait: 600 },
    ],
  },
  {
    name: "tab-order-wide",
    route: "/jobs",
    ready: "[data-id]",
    widths: [1440],
    fullPage: false,
    steps: [...tabs(3), { waitFor: "header nav.tabs a[href='/']:focus" }],
  },
  {
    name: "nav-focus-follows",
    route: "/jobs",
    ready: "[data-id]",
    widths: [1440],
    fullPage: false,
    steps: [
      ...tabs(3),
      { waitFor: "header nav.tabs a[href='/']:focus" },
      { resize: [390, 844] },
      { waitFor: "nav.tabs.bottom a[href='/']:focus" },
      { resize: [1440, 900] },
      { waitFor: "header nav.tabs a[href='/']:focus" },
      { click: "main h1" },
      { resize: [390, 844] },
      { absent: "nav.tabs a:focus" },
    ],
  },
  {
    name: "jobs-row-names",
    route: "/jobs",
    ready: "[data-id]",
    widths: [1440, 390],
    fullPage: false,
    steps: [
      {
        waitFor:
          "role=link[name=/^Bin 2×3 · 6u, on Elegoo Neptune, printed in 1 h 13 min, [^,·]+$/]",
      },
      { waitFor: "role=link[name=/^Bin 1×1 · 3u, on Elegoo Neptune, failed at Send, [^,·]+$/]" },
      { absent: "role=link[name=/ ,/]" },
      { absent: "role=link[name=/Note:/]" },
      { waitFor: `${FAILED}[aria-describedby]` },
      { waitFor: "main .why[id^='why-'] >> text=Conveyor couldn't reach the printer." },
      { waitFor: "main .note[id^='note-'] >> text=Note:" },
    ],
  },
];
