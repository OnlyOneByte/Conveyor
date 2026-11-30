import { type Writable, writable } from "svelte/store";

export type Politeness = "polite" | "assertive";

const SETTLE_MS = 80;

export const announcements = { polite: writable(""), assertive: writable("") };

interface Pending {
  lines: string[];
  done: Promise<void>;
}

export const announcer = (regions: Record<Politeness, Writable<string>>) => {
  const pending: Partial<Record<Politeness, Pending>> = {};
  return (message: string, level: Politeness = "polite"): Promise<void> => {
    const waiting = pending[level];
    if (waiting) {
      if (!waiting.lines.includes(message)) waiting.lines.push(message);
      return waiting.done;
    }
    const region = regions[level];
    const lines = [message];
    region.set("");
    const done = new Promise<void>((resolve) =>
      setTimeout(() => {
        pending[level] = undefined;
        region.set(lines.join(" "));
        resolve();
      }, SETTLE_MS),
    );
    pending[level] = { lines, done };
    return done;
  };
};

export const announce = announcer(announcements);
