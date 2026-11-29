import { describe, expect, test } from "bun:test";
import { firstShown, toMs } from "./handoff.js";

const node = (shown: boolean) => ({ getClientRects: () => (shown ? [{}] : []) });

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
});
