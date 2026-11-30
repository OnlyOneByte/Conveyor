import { afterEach, describe, expect, test } from "bun:test";
import { firstShown, handOff, toMs } from "./handoff.js";

const node = (shown: boolean) => ({ getClientRects: () => (shown ? [{}] : []) });
const box = (left: number, top: number) => ({
  getBoundingClientRect: () => ({ left, top, width: 20, height: 10 }),
});
const GLOBALS = ["document", "getComputedStyle"];
const saved = GLOBALS.map((key) => Reflect.get(globalThis, key));

afterEach(() => {
  for (const [i, key] of GLOBALS.entries()) Reflect.set(globalThis, key, saved[i]);
});

function stage(hop: string, targets = 1) {
  const classes = new Set<string>();
  const listeners = new Map<string, (event: { target: unknown }) => void>();
  const target = {
    ...node(true),
    ...box(100, 0),
    classList: { add: (c: string) => classes.add(c), remove: (c: string) => classes.delete(c) },
    addEventListener: (type: string, fn: (event: { target: unknown }) => void) =>
      listeners.set(type, fn),
    removeEventListener: (type: string) => listeners.delete(type),
  };
  let finish = () => {};
  let cancel = () => {};
  const finished = new Promise<void>((resolve, reject) => {
    finish = resolve;
    cancel = () => reject(new Error("canceled"));
  });
  const animations: { options: { duration: number; easing: string } }[] = [];
  const attrs = new Map<string, string>();
  const token = {
    className: "",
    textContent: "",
    style: { left: "", top: "" },
    removed: false,
    setAttribute: (name: string, value: string) => attrs.set(name, value),
    remove: () => {
      token.removed = true;
    },
    animate: (_frames: unknown, options: { duration: number; easing: string }) => {
      animations.push({ options });
      return { finished };
    },
  };
  const appended: unknown[] = [];
  Reflect.set(globalThis, "document", {
    documentElement: {},
    querySelectorAll: () => (targets ? [node(false), target] : [node(false)]),
    createElement: () => token,
    body: { append: (child: unknown) => appended.push(child) },
  });
  Reflect.set(globalThis, "getComputedStyle", () => ({
    getPropertyValue: (name: string) => (name === "--t-hop" ? hop : " ease-in "),
  }));
  return { classes, listeners, target, token, attrs, appended, animations, finish, cancel };
}

describe("the print hand-off", () => {
  test("reads a motion token in ms or s, and treats a zeroed or missing one as no motion", () => {
    expect(toMs("600ms")).toBe(600);
    expect(toMs(" 1.3s")).toBe(1300);
    expect(toMs("0ms")).toBe(0);
    expect(toMs("")).toBe(0);
  });

  test("aims at the first belt target that's on screen, or none", () => {
    const hidden = node(false);
    const shown = node(true);
    expect(firstShown([hidden, shown])).toBe(shown);
    expect(firstShown([hidden])).toBeNull();
  });

  test("does nothing with no belt on screen, or when reduced motion zeroes the hop", () => {
    const none = stage("600ms", 0);
    expect(handOff(box(0, 0), "Bin")).toBeUndefined();
    expect(none.appended).toEqual([]);
    const still = stage("0ms");
    expect(handOff(box(0, 0), "Bin")).toBeUndefined();
    expect(still.appended).toEqual([]);
  });

  test("flies a hidden token to the belt, then pulses the target until its own animation ends", async () => {
    const s = stage("600ms");
    const flight = handOff(box(0, 40), "Bin 2×3");
    expect(s.appended).toEqual([s.token]);
    expect(s.token).toMatchObject({ className: "handoff", textContent: "Bin 2×3" });
    expect(s.token.style).toEqual({ left: "10px", top: "45px" });
    expect(s.attrs.get("aria-hidden")).toBe("true");
    expect(s.animations[0]?.options).toEqual({ duration: 600, easing: "ease-in" });
    expect(s.classes.has("arrived")).toBe(false);
    s.finish();
    await flight;
    expect(s.token.removed).toBe(true);
    expect(s.classes.has("arrived")).toBe(true);
    s.listeners.get("animationend")?.({ target: {} });
    expect(s.classes.has("arrived")).toBe(true);
    s.listeners.get("animationend")?.({ target: s.target });
    expect(s.classes.has("arrived")).toBe(false);
    expect(s.listeners.size).toBe(0);
  });

  test("a canceled flight removes the token without pulsing the belt", async () => {
    const s = stage("1s");
    const flight = handOff(box(0, 0), "Bin");
    expect(s.animations[0]?.options.duration).toBe(1000);
    s.cancel();
    await flight;
    expect(s.token.removed).toBe(true);
    expect(s.classes.has("arrived")).toBe(false);
  });
});
