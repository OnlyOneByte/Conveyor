import type { Scene, Step } from "../scene.ts";
import { STL } from "./01-make.ts";

const refused = (
  name: string,
  file: string,
  text: string,
  says: string,
  first: Step[] = [],
): Scene => ({
  name,
  route: "/",
  ready: "text=How big?",
  steps: [
    ...first,
    { click: "role=tab[name='Upload STL']" },
    { upload: "input[type=file]", name: file, text },
    { waitFor: `.up .notice.err [role=alert] >> text=${says}` },
    { waitFor: ".mat .empty >> text=Your model shows here once you choose a file." },
    { wait: 500 },
  ],
});

const fault: Step = {
  fulfill: "**/api/uploads",
  method: "POST",
  status: 500,
  json: { error: "internal error" },
};

export const scenes: Scene[] = [
  refused("make-upload-empty", "empty.stl", "", "Couldn't upload empty.stl: the file is empty."),
  refused("make-upload-not-stl", "notes.stl", "not a model", "the file isn't an STL model."),
  refused(
    "make-upload-fault",
    "bin.stl",
    "solid bin\nfacet\n",
    "Couldn't upload bin.stl. Try again.",
    [fault],
  ),
  {
    name: "make-upload-details-390",
    route: "/",
    ready: "text=How big?",
    widths: [390],
    fullPage: false,
    steps: [
      fault,
      { click: "role=tab[name='Upload STL']" },
      { upload: "input[type=file]", name: "bin.stl", text: "solid bin\nfacet\n" },
      { waitFor: "[role=alert] >> text=Couldn't upload bin.stl. Try again." },
      { click: ".up summary" },
      { waitFor: ".up pre >> text=internal error" },
      { above: ".up details", of: ".up .drop" },
      { above: ".up details", of: ".dock" },
      { wait: 500 },
    ],
  },
  {
    name: "make-upload-retry",
    route: "/",
    ready: "text=How big?",
    widths: [1440, 390],
    fullPage: false,
    record: true,
    steps: [
      { ...fault, times: 1 },
      { click: "role=tab[name='Upload STL']" },
      { upload: "input[type=file]", name: "bin.stl", text: STL },
      { waitFor: "[role=alert] >> text=Couldn't upload bin.stl. Try again." },
      { scroll: ".up .notice" },
      { wait: 600 },
      { click: ".up .notice button >> text=Try again" },
      { waitFor: ".up .drop.ready >> text=ready to print" },
      { absent: ".up .notice" },
      { waitFor: ".up .drop input:focus", timeout: 3000 },
      { wait: 900 },
    ],
  },
  {
    name: "make-upload-no-retry",
    route: "/",
    ready: "text=How big?",
    widths: [1440],
    fullPage: false,
    steps: [
      { click: "role=tab[name='Upload STL']" },
      { upload: "input[type=file]", name: "notes.stl", text: "not a model" },
      { waitFor: ".up [role=alert] >> text=the file isn't an STL model." },
      { absent: ".up .notice button" },
      { absent: ".up .notice .act" },
    ],
  },
];
