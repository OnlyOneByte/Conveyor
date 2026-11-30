import type { Scene } from "../scene.ts";
import { profiles } from "./06-settings.ts";

const LONG = "Voron_PETG_0.25mm_high_speed_ABS_tuned_v2_final";
const ROW = `section[aria-labelledby=profiles-h] li:has-text("${LONG}")`;

const longName = (name: string, widths: (390 | 1440)[]): Scene => ({
  name,
  route: "/printers",
  ready: "h1",
  visits: ["/settings"],
  widths,
  fullPage: false,
  record: true,
  steps: [
    {
      fulfill: "**/api/catalog/profiles",
      method: "GET",
      status: 200,
      json: [
        ...profiles,
        {
          id: "orca/long-name",
          slicerId: "orca",
          name: LONG,
          path: "/profiles/long-name",
          gcodeFlavor: "klipper",
          bundled: false,
        },
      ],
    },
    { follow: "/settings" },
    { waitFor: `${ROW} .facts` },
    { scroll: ROW },
    { wait: 500 },
    { fits: `${ROW} .t b` },
    { fits: `${ROW} .big.danger` },
    { wait: 600 },
  ],
});

export const scenes: Scene[] = [
  longName("settings-long-name-phone", [390]),
  longName("settings-long-name-wide", [1440]),
];
