import { describe, expect, test } from "bun:test";
import { makeShown, showMake } from "./make-shown.js";

describe("whether Make is on screen", () => {
  test("is true while shown, and false again once the page lets go", () => {
    expect(makeShown()).toBe(false);
    const hide = showMake();
    expect(makeShown()).toBe(true);
    hide();
    expect(makeShown()).toBe(false);
  });
});
