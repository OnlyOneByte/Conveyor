import { afterEach, describe, expect, test } from "bun:test";
import { REACH_MS } from "./printer-status.js";
import { type Reach, reachNews } from "./reach-news.js";
import { browser, type Hooks, recheck } from "./recheck.js";

const GLOBALS = ["document", "setInterval", "clearInterval"];
const saved = GLOBALS.map((key) => Reflect.get(globalThis, key));

afterEach(() => {
  for (const [i, key] of GLOBALS.entries()) Reflect.set(globalThis, key, saved[i]);
});

function fakeClock(shown = true) {
  const state = { shown, tick: () => {}, show: () => {}, stopped: 0 };
  const hooks: Hooks = {
    visible: () => state.shown,
    repeat: (run) => {
      state.tick = run;
      return () => {
        state.stopped += 1;
      };
    },
    onShow: (run) => {
      state.show = run;
      return () => {
        state.stopped += 1;
      };
    },
  };
  return { state, hooks };
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

describe("Make re-checking printers it couldn't reach", () => {
  test("asks again only about the printers that are still unreachable, each tick", async () => {
    const { state, hooks } = fakeClock();
    const asked: string[] = [];
    let down = new Set(["elegoo", "garage"]);
    const stop = recheck(
      () => down,
      async (id) => asked.push(id),
      hooks,
    );
    expect(asked).toEqual([]);
    state.tick();
    await settle();
    expect(asked).toEqual(["elegoo", "garage"]);
    down = new Set(["garage"]);
    state.tick();
    await settle();
    expect(asked).toEqual(["elegoo", "garage", "garage"]);
    stop();
    expect(state.stopped).toBe(2);
  });

  test("skips a tick while the tab is hidden, and asks at once when it's shown again", async () => {
    const { state, hooks } = fakeClock(false);
    const asked: string[] = [];
    recheck(
      () => ["elegoo"],
      async (id) => asked.push(id),
      hooks,
    );
    state.tick();
    await settle();
    expect(asked).toEqual([]);
    state.shown = true;
    state.show();
    await settle();
    expect(asked).toEqual(["elegoo"]);
  });

  test("doesn't start a second round while one is still waiting for answers", async () => {
    const { state, hooks } = fakeClock();
    let answer = () => {};
    let asked = 0;
    const probe = () => {
      asked += 1;
      return new Promise<void>((resolve) => {
        answer = resolve;
      });
    };
    recheck(() => ["elegoo"], probe, hooks);
    state.tick();
    state.tick();
    state.show();
    expect(asked).toBe(1);
    answer();
    await settle();
    state.tick();
    expect(asked).toBe(2);
  });

  test("announces a printer's recovery once, however many rounds follow", async () => {
    const { state, hooks } = fakeClock();
    const said: string[] = [];
    let seen = new Map<string, Reach>([["elegoo", "down"]]);
    const down = new Set(["elegoo"]);
    const probe = async (id: string) => {
      const news = reachNews(seen, [{ id, name: "Elegoo Neptune", reach: "up" }]);
      seen = news.next;
      if (news.said) said.push(news.said);
      down.delete(id);
    };
    recheck(() => [...down], probe, hooks);
    for (let i = 0; i < 3; i += 1) {
      state.tick();
      await settle();
    }
    expect(said).toEqual(["Elegoo Neptune is back online."]);
  });
});

describe("the browser's clock and visibility", () => {
  test("ticks every REACH_MS and stops the interval", () => {
    const timers: { ms: number; cleared: boolean }[] = [];
    Reflect.set(globalThis, "setInterval", (_run: () => void, ms: number) => {
      timers.push({ ms, cleared: false });
      return timers.length - 1;
    });
    Reflect.set(globalThis, "clearInterval", (id: number) => {
      const timer = timers[id];
      if (timer) timer.cleared = true;
    });
    const stop = browser.repeat(() => {});
    expect(timers).toEqual([{ ms: REACH_MS, cleared: false }]);
    stop();
    expect(timers[0]?.cleared).toBe(true);
  });

  test("runs on visibilitychange only once the tab is visible, until stopped", () => {
    const listeners = new Set<() => void>();
    const doc = {
      visibilityState: "hidden",
      addEventListener: (_type: string, fn: () => void) => listeners.add(fn),
      removeEventListener: (_type: string, fn: () => void) => listeners.delete(fn),
    };
    Reflect.set(globalThis, "document", doc);
    let runs = 0;
    const stop = browser.onShow(() => {
      runs += 1;
    });
    for (const fn of listeners) fn();
    expect(runs).toBe(0);
    expect(browser.visible()).toBe(false);
    doc.visibilityState = "visible";
    for (const fn of listeners) fn();
    expect(runs).toBe(1);
    stop();
    expect(listeners.size).toBe(0);
  });
});
