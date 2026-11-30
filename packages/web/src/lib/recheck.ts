import { REACH_MS } from "./printer-status.js";

type Stop = () => void;

export interface Hooks {
  visible: () => boolean;
  repeat: (run: () => void) => Stop;
  onShow: (run: () => void) => Stop;
}

const visible = () => document.visibilityState === "visible";

export const browser: Hooks = {
  visible,
  repeat: (run) => {
    const timer = setInterval(run, REACH_MS);
    return () => clearInterval(timer);
  },
  onShow: (run) => {
    const shown = () => {
      if (visible()) run();
    };
    document.addEventListener("visibilitychange", shown);
    return () => document.removeEventListener("visibilitychange", shown);
  },
};

export function recheck(
  due: () => Iterable<string>,
  probe: (id: string) => Promise<unknown>,
  hooks: Hooks = browser,
): Stop {
  let running = false;
  const round = async () => {
    if (running || !hooks.visible()) return;
    running = true;
    try {
      await Promise.all([...due()].map(probe));
    } finally {
      running = false;
    }
  };
  const stops = [hooks.repeat(() => void round()), hooks.onShow(() => void round())];
  return () => {
    for (const stop of stops) stop();
  };
}
