import type { Scene, Step } from "../scene.ts";
import { STL } from "./01-make.ts";

const ZONE = "label.drop";
const SAID = "[aria-live=polite]";
const UPLOADS = "**/api/uploads";
const INSTANT = "^(?:(?:0s|1e-06s)(?:, )?)+$";
const uploadTab: Step = { click: "role=tab[name='Upload STL']" };
const holdStl: Step = { drag: ZONE, name: "bin.stl", mime: "", text: STL };

const dropStl = (name: string, widths: (390 | 1440)[]): Scene => ({
  name,
  route: "/",
  ready: "text=How big?",
  widths,
  fullPage: false,
  record: true,
  steps: [
    { stall: UPLOADS, method: "POST", status: 200, json: { uploadId: "dropped-bin" } },
    uploadTab,
    { waitFor: `${ZONE} >> text=Drop an STL file here` },
    { wait: 400 },
    holdStl,
    { waitFor: `${ZONE}.over >> text=Drop to upload` },
    { wait: 700 },
    { ...holdStl, end: "drop" },
    { waitFor: `${SAID} >> text=Uploading bin.stl.` },
    { waitFor: `${ZONE} >> text=Uploading bin.stl…` },
    { absent: `${ZONE}.over` },
    { release: UPLOADS },
    { waitFor: `${ZONE}.ready >> text=ready to print` },
    { waitFor: `${SAID} >> text=bin.stl is uploaded and ready to print.` },
    { wait: 900 },
  ],
});

const job = (state: string, progress: number) => ({
  jobId: "landing-row",
  state,
  at: Date.UTC(2026, 0, 1, 12, 30),
  progress,
  printerId: "elegoo-1",
  profileId: "orca/klipper-pla-0.2",
  generator: { id: "gridfinity", params: { gridX: 2, gridY: 2, heightUnits: 3 } },
  createdAt: Date.UTC(2026, 0, 1, 12, 30),
});

const finished = {
  id: "landing-row",
  request: {
    generator: { id: "gridfinity", params: { gridX: 2, gridY: 2, heightUnits: 3 } },
    printerId: "elegoo-1",
    profileId: "orca/klipper-pla-0.2",
  },
  state: "done",
  createdAt: Date.UTC(2026, 0, 1, 12, 30),
  updatedAt: Date.UTC(2026, 0, 1, 13, 40),
};

const ROW = "a.row[data-id='landing-row']";
const lands: Step[] = [
  { fulfill: "**/api/jobs/active", status: 200, json: [job("printing", 0.92)] },
  { waitFor: `${ROW}.s-printing`, timeout: 8000 },
  { wait: 600 },
  { fulfill: "**/api/jobs-history?*", status: 200, json: [finished] },
  { fulfill: "**/api/jobs/active", status: 200, json: [] },
  { waitFor: `${ROW}.s-done.landed`, timeout: 8000 },
  { computed: `${ROW}.landed .g`, property: "animation-name", matches: "^land$" },
];

const rowLands = (name: string, widths: (390 | 1440)[]): Scene => ({
  name,
  route: "/jobs",
  ready: "[data-id]",
  widths,
  fullPage: false,
  record: true,
  steps: [...lands, { wait: 900 }],
});

export const scenes: Scene[] = [
  dropStl("make-drop-stl-wide", [1440]),
  dropStl("make-drop-stl-phone", [390]),
  {
    name: "make-drop-wrong",
    route: "/",
    ready: "text=How big?",
    widths: [1440, 390],
    fullPage: false,
    steps: [
      uploadTab,
      { drag: ZONE, name: "notes.txt", mime: "text/plain", text: "not a model" },
      { waitFor: `${ZONE}.wrong >> text=That isn't an STL file` },
      { absent: `${ZONE}.over` },
      { drag: ZONE, name: "notes.txt", mime: "text/plain", end: "leave" },
      { absent: `${ZONE}.wrong` },
      { waitFor: `${ZONE} >> text=Drop an STL file here` },
      { absent: `${SAID} >> text=Uploading` },
    ],
  },
  {
    name: "make-drop-reduced",
    route: "/",
    ready: "text=How big?",
    widths: [1440],
    fullPage: false,
    reducedMotion: true,
    steps: [
      uploadTab,
      holdStl,
      { waitFor: `${ZONE}.over` },
      { computed: `${ZONE}.over`, property: "transition-duration", matches: INSTANT },
      { ...holdStl, end: "drop" },
      { waitFor: `${SAID} >> text=bin.stl is uploaded and ready to print.` },
    ],
  },
  rowLands("jobs-row-lands-wide", [1440]),
  rowLands("jobs-row-lands-phone", [390]),
  {
    name: "jobs-row-lands-reduced",
    route: "/jobs",
    ready: "[data-id]",
    widths: [1440],
    fullPage: false,
    reducedMotion: true,
    steps: [
      ...lands,
      { computed: ROW, property: "animation-duration", matches: INSTANT },
      { computed: `${ROW} .g`, property: "animation-duration", matches: INSTANT },
    ],
  },
  {
    name: "jobs-row-revisit",
    route: "/jobs",
    ready: "[data-id]",
    widths: [1440],
    fullPage: false,
    steps: [
      ...lands,
      { follow: "/printers" },
      { waitFor: "main h1" },
      { history: "back" },
      { waitFor: `${ROW}.s-done` },
      { absent: ".row.landed" },
    ],
  },
  {
    name: "jobs-row-filter",
    route: "/jobs",
    ready: "[data-id]",
    widths: [1440],
    fullPage: false,
    steps: [
      ...lands,
      { click: ".pill >> text=Printed" },
      { waitFor: `${ROW}.s-done` },
      { absent: ".row.landed" },
    ],
  },
];
