import { announce } from "./announce.js";

export type Reach = "up" | "down";

export interface Reading {
  id: string;
  name: string;
  reach: Reach | null;
}

const TONES: Record<string, Reach> = { ready: "up", busy: "up", offline: "down" };
const line = (name: string, reach: Reach) =>
  reach === "up" ? `${name} is back online.` : `${name} isn't answering.`;

export function reachNews(seen: ReadonlyMap<string, Reach>, now: Reading[]) {
  const next = new Map(seen);
  const said: string[] = [];
  const back: string[] = [];
  for (const { id, name, reach } of now) {
    if (!reach) continue;
    const was = seen.get(id);
    next.set(id, reach);
    if (!was || was === reach) continue;
    if (reach === "up") back.push(id);
    said.push(line(name, reach));
  }
  return { next, said: said.join(" "), back };
}

const queued: string[] = [];

export function toneNews(
  name: string,
  was: string,
  now: string,
  say: (text: string) => unknown = announce,
) {
  const [before, after] = [TONES[was], TONES[now]];
  if (!before || !after || before === after) return false;
  if (!queued.length) queueMicrotask(() => void say(queued.splice(0).join(" ")));
  queued.push(line(name, after));
  return after === "up";
}
