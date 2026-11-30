import type { Scene, Step } from "../scene.ts";
import { fleetPage } from "./13-printers.ts";

const card = (id: string) => `li.card:has(h2#printer-${id})`;
const SAID = "[aria-live=polite]";
const INSTANT = "^(?:0s|1e-06s)$";

const reach = (id: string, json: object): Step => ({
  fulfill: `**/api/catalog/printers/${id}/reachable`,
  status: 200,
  json,
});
const elegooBack = reach("elegoo-1", {
  reachable: true,
  latencyMs: 8,
  host: "192.168.1.61",
  port: 3030,
});
const garageGone = reach("klipper-garage", {
  reachable: false,
  host: "garage.local",
  port: 7125,
  reason: "timeout",
});

const checkAgain: Step[] = [
  { click: "main .acts >> text=More" },
  { click: "[popover]:popover-open >> text=Check printers again" },
];

const quietOnLoad: Step[] = [
  { waitFor: `${card("elegoo-1")} .pill.offline` },
  { absent: `${SAID} >> text=isn't answering` },
  { absent: ".pill.back" },
];

const back = (name: string, widths: (390 | 1440)[]): Scene => ({
  ...fleetPage(
    name,
    [
      ...quietOnLoad,
      elegooBack,
      ...checkAgain,
      { waitFor: `${card("elegoo-1")} .pill.back:not(.offline)` },
      {
        computed: `${card("elegoo-1")} .pill`,
        pseudo: "::before",
        property: "animation-name",
        matches: "ping",
      },
      { waitFor: `${SAID} >> text=Elegoo Neptune is back online.` },
      { wait: 900 },
    ],
    true,
  ),
  widths,
  fullPage: false,
});

const chip = (name: string) => `fieldset .pill:has(b:text-is("${name}"))`;

export const scenes: Scene[] = [
  {
    name: "make-printer-back",
    route: "/",
    ready: "text=How big?",
    widths: [1440],
    fullPage: false,
    steps: [
      { waitFor: `${chip("Elegoo Neptune")} >> text=Not reachable` },
      { waitFor: `${chip("Garage Klipper")} >> text=Not reachable` },
      { absent: `${SAID} >> text=back online` },
      elegooBack,
      reach("klipper-garage", { reachable: true, latencyMs: 6, host: "garage.local", port: 7125 }),
      { shown: true },
      { waitFor: `${SAID} >> text=Elegoo Neptune is back online.` },
      { waitFor: `${SAID} >> text=Garage Klipper is back online.` },
      { absent: "fieldset .pill >> text=Not reachable" },
      { waitFor: `${chip("Elegoo Neptune")} span.back` },
    ],
  },
  back("printer-back-wide", [1440]),
  back("printer-back-phone", [390]),
  {
    ...fleetPage("printer-gone", [
      ...quietOnLoad,
      garageGone,
      ...checkAgain,
      { waitFor: `${card("klipper-garage")} .pill.offline` },
      { waitFor: `${SAID} >> text=Garage Klipper isn't answering.` },
      { absent: ".pill.back" },
    ]),
    widths: [1440],
    fullPage: false,
  },
  {
    ...fleetPage("printer-both", [
      ...quietOnLoad,
      elegooBack,
      garageGone,
      ...checkAgain,
      { waitFor: `${card("klipper-garage")} .pill.offline` },
      {
        waitFor: `${SAID} >> text="Elegoo Neptune is back online. Garage Klipper isn't answering."`,
      },
    ]),
    widths: [1440],
    fullPage: false,
  },
  {
    ...fleetPage("printer-back-revisit", [
      elegooBack,
      ...checkAgain,
      { waitFor: `${card("elegoo-1")} .pill.back` },
      { follow: "/jobs" },
      { waitFor: "main h1" },
      { history: "back" },
      { waitFor: `${card("elegoo-1")} .pill:not(.offline)` },
      { absent: ".pill.back" },
    ]),
    widths: [1440],
    fullPage: false,
  },
  {
    ...fleetPage("printer-back-reduced", [
      elegooBack,
      ...checkAgain,
      { waitFor: `${card("elegoo-1")} .pill.back` },
      {
        computed: `${card("elegoo-1")} .pill`,
        pseudo: "::before",
        property: "animation-duration",
        matches: INSTANT,
      },
      { waitFor: `${SAID} >> text=Elegoo Neptune is back online.` },
    ]),
    widths: [1440, 390],
    fullPage: false,
    reducedMotion: true,
  },
];
