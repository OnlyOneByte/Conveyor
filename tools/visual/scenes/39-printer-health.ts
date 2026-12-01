import type { Scene } from "../scene.ts";
import { fleetPage } from "./13-printers.ts";

const GARAGE = ".card:has(#printer-klipper-garage) .how";

const health = (name: string, widths: (390 | 1440)[]): Scene => ({
  ...fleetPage(
    name,
    [
      { waitFor: "main .sub >> text=3 printers · 1 busy · 1 offline · 3 jobs waiting" },
      { waitFor: `${GARAGE} span >> text=· garage.local:7125` },
      { wait: 900 },
    ],
    true,
  ),
  widths,
  fullPage: false,
});

export const scenes: Scene[] = [
  health("printers-health-wide", [1440]),
  health("printers-health-phone", [390]),
];
