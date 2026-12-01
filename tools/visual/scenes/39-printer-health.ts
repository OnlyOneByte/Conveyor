import type { Scene } from "../scene.ts";
import { dialog, fleetPage } from "./13-printers.ts";

const GARAGE = ".card:has(#printer-klipper-garage) .how";
const V6 = ".card:has(#printer-v6) .how";
const LONG = ".card:has(#printer-long-host) .how";
const LAN = ".card:has(#printer-lan) .how";

const health = (name: string, widths: (390 | 1440)[]): Scene => ({
  ...fleetPage(
    name,
    [
      { waitFor: "main .sub >> text=3 printers · 1 busy · 1 offline · 3 jobs waiting" },
      { waitFor: `${GARAGE} .at >> text=· garage.local:7125` },
      { computed: "main ul.grid", property: "align-items", matches: "^start$" },
      { wait: 900 },
    ],
    true,
  ),
  widths,
  fullPage: false,
});

const far = [
  {
    id: "v6",
    transportId: "moonraker",
    name: "Workshop Voron",
    address: "[fd12:3456:789a:1::42]:7125",
    hasSecrets: false,
  },
  {
    id: "long-host",
    transportId: "moonraker",
    name: "Trident",
    address: "voron-trident-300.workshop.garage.home.arpa:7125",
    hasSecrets: false,
  },
  {
    id: "lan",
    transportId: "moonraker",
    name: "Bench Klipper",
    address: "192.168.100.200",
    hasSecrets: false,
  },
];

const longAddress = (name: string, widths: (390 | 1440)[]): Scene => ({
  name,
  route: "/settings",
  ready: "h1",
  widths,
  fullPage: false,
  steps: [
    { fulfill: "**/api/catalog/printers", method: "GET", status: 200, json: far },
    { fulfill: "**/api/jobs/active", status: 200, json: [] },
    { follow: "/printers" },
    { waitFor: `${V6} .at >> text=· [fd12:3456:789a:1::42]:7125` },
    { waitFor: `${LONG} .at >> text=· voron-trident-300.workshop.garage.home.arpa:7125` },
    { absent: `${V6} .at:not(:has(wbr:nth-of-type(7)))` },
    { absent: `${LONG} .at:not(:has(wbr:nth-of-type(6)))` },
    { waitFor: `${LAN} .at >> text=· 192.168.100.200` },
    { lines: `${LAN} .at`, max: 1 },
    { fits: V6 },
    { fits: LONG },
  ],
});

export const scenes: Scene[] = [
  health("printers-health-wide", [1440]),
  health("printers-health-phone", [390]),
  longAddress("printers-long-address-wide", [1440]),
  longAddress("printers-long-address-phone", [390]),
  {
    name: "printers-software-error",
    route: "/settings",
    ready: "h1",
    widths: [1440, 390],
    fullPage: false,
    steps: [
      { fulfill: "**/api/catalog/transports", method: "GET", status: 200, json: [] },
      { follow: "/printers" },
      { click: "button:has-text('Add printer')" },
      { waitFor: `${dialog} >> text=Printer software` },
      { click: `${dialog} button[type=submit]` },
      { waitFor: `${dialog} select.bad + .error >> text=Choose the printer's software.` },
      { waitFor: `${dialog} select.bad + .error + .hint` },
      { wait: 400 },
    ],
  },
];
