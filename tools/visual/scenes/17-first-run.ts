import type { Scene, Step } from "../scene.ts";
import { emptyCard } from "./02-jobs.ts";
import { dialog } from "./13-printers.ts";

const PRINTERS = "**/api/catalog/printers";
const field = (name: string) => `${dialog} >> role=textbox[name="${name}"s]`;
const mk4 = {
  id: "mk4",
  transportId: "moonraker",
  name: "MK4",
  address: "10.0.0.9",
  hasSecrets: false,
};

const noPrinters: Step = {
  fulfill: "**/api/catalog/printers",
  method: "GET",
  status: 200,
  json: [],
};

const uploadOnly: Step = {
  fulfill: "**/api/catalog/printers",
  method: "GET",
  status: 200,
  json: [
    {
      id: "stl-only",
      transportId: "moonraker",
      name: "STL Only",
      address: "10.0.0.5",
      hasSecrets: false,
      allowedGenerators: ["passthrough"],
    },
  ],
};

export const scenes: Scene[] = [
  {
    name: "first-run-make",
    route: "/",
    ready: "text=How big?",
    visits: ["/printers"],
    steps: [
      noPrinters,
      { follow: "/settings" },
      { follow: "/" },
      { waitFor: "#make-where .state >> text=Add your first printer" },
      { waitFor: ".dock >> text=Add a printer, then print." },
      { waitFor: ".dock a.print[href='/printers?add'] >> text=Add printer" },
      { absent: ".dock button.print" },
      { absent: ".dock .change" },
      { wait: 400 },
    ],
  },
  {
    name: "first-run-add",
    route: "/",
    ready: "text=How big?",
    visits: ["/printers"],
    widths: [390],
    fullPage: false,
    steps: [
      noPrinters,
      { follow: "/settings" },
      { follow: "/" },
      { click: "#make-where .state a >> text=Add a printer" },
      { waitFor: "dialog[open] >> text=Add printer" },
      { press: "Escape" },
      { waitFor: "main .state button.primary:focus >> text=Add a printer" },
      { absent: "main .acts >> text=Add printer" },
      { history: "back", url: "/" },
      { waitFor: "text=How big?" },
      { history: "forward", url: "/printers" },
      { waitFor: "main .state h2 >> text=Add your first printer" },
      { absent: "dialog[open]" },
      { wait: 400 },
    ],
  },
  {
    name: "first-run-dock",
    route: "/",
    ready: "text=How big?",
    visits: ["/printers"],
    fullPage: false,
    steps: [
      noPrinters,
      { follow: "/settings" },
      { follow: "/" },
      { click: ".dock a.print >> text=Add printer" },
      { waitFor: "dialog[open] >> text=Add printer" },
      { wait: 400 },
    ],
  },
  {
    name: "first-run-printers",
    route: "/settings",
    ready: "h1",
    steps: [
      noPrinters,
      { follow: "/printers" },
      { waitFor: "main .state h2 >> text=Add your first printer" },
      ...emptyCard("main .state.empty", "button.btn.primary >> text=Add a printer"),
      { absent: "main .acts >> text=Add printer" },
      { click: "main .state button >> text=Add a printer" },
      { waitFor: "dialog[open] >> text=Add printer" },
      { press: "Escape" },
      { waitFor: "main .state button:focus >> text=Add a printer" },
      { wait: 400 },
    ],
  },
  {
    name: "first-run-printers-save",
    route: "/settings",
    ready: "h1",
    visits: ["/printers"],
    steps: [
      noPrinters,
      { follow: "/printers" },
      { click: "main .state button >> text=Add a printer" },
      { waitFor: `${dialog} >> text=Printer software` },
      { type: field("Name"), text: "MK4" },
      { type: field("Address"), text: "10.0.0.9" },
      { fulfill: PRINTERS, method: "PUT", status: 200, json: { ok: true } },
      { fulfill: PRINTERS, method: "GET", status: 200, json: [mk4] },
      { click: `${dialog} button[type=submit]` },
      { waitFor: "text=Added MK4" },
      { waitFor: "main ul[aria-label=Printers] li" },
      { absent: "main .state" },
      { waitFor: "main .acts button.primary:focus >> text=Add printer" },
      { waitFor: "main .next[role=status] >> text=MK4 is set up." },
      { waitFor: "main .next a.btn.primary[href='/'] >> text=Make something" },
      {
        waitFor:
          "main .card .now >> text=It has never answered, so check that it's on and that its address is right.",
      },
    ],
  },
  {
    name: "first-run-save-twice",
    route: "/settings",
    ready: "h1",
    visits: ["/printers"],
    widths: [1440],
    steps: [
      noPrinters,
      { follow: "/printers" },
      { click: "main .state button >> text=Add a printer" },
      { waitFor: `${dialog} >> text=Printer software` },
      { type: field("Name"), text: "MK4" },
      { type: field("Address"), text: "10.0.0.9" },
      { fulfill: PRINTERS, method: "PUT", status: 200, json: { ok: true } },
      { fulfill: PRINTERS, method: "GET", status: 200, json: [mk4] },
      { click: `${dialog} button[type=submit]` },
      { waitFor: ".toast >> text=Added MK4" },
      { absent: ":modal" },
      { press: "Enter" },
      { wait: 600 },
      { absent: ".toasts > .toast ~ .toast" },
    ],
  },
  {
    name: "first-run-limited",
    route: "/settings",
    ready: "h1",
    visits: ["/"],
    steps: [
      uploadOnly,
      { follow: "/" },
      { waitFor: "#make-where >> text=No printer can print this yet." },
      { absent: "#make-where .state" },
      { absent: ".dock >> text=Add a printer, then print." },
      { waitFor: ".dock button.print >> text=Print" },
      { absent: ".dock a.print" },
      { wait: 400 },
    ],
  },
];
