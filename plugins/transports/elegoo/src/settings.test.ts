import { describe, expect, test } from "bun:test";
import { checkElegooSettings } from "./index";
import {
  STATUS_TIMEOUT_ENV,
  STATUS_TIMEOUT_MAX_MS,
  statusTimeoutMs,
  WS_PORT_ENV,
  wsPort,
} from "./settings";

const BAD = ["abc", "0", "-5", "1.5", "1e3", "+500", "0x10", "Infinity"];

describe(STATUS_TIMEOUT_ENV, () => {
  test("defaults to 10 minutes when unset or empty, and takes 1 to 24 hours", () => {
    expect(statusTimeoutMs({})).toBe(600_000);
    expect(statusTimeoutMs({ [STATUS_TIMEOUT_ENV]: " " })).toBe(600_000);
    expect(statusTimeoutMs({ [STATUS_TIMEOUT_ENV]: "1" })).toBe(1);
    expect(statusTimeoutMs({ [STATUS_TIMEOUT_ENV]: String(STATUS_TIMEOUT_MAX_MS) })).toBe(
      86_400_000,
    );
  });

  test.each([...BAD, "86400001"])("refuses %p, naming the setting and the range", (raw) => {
    expect(() => statusTimeoutMs({ [STATUS_TIMEOUT_ENV]: raw })).toThrow(
      `${STATUS_TIMEOUT_ENV} must be a whole number of milliseconds from 1 to 86400000, got ${raw}`,
    );
  });
});

describe(WS_PORT_ENV, () => {
  test("defaults to 3030 when unset or empty, and takes 1 to 65535", () => {
    expect(wsPort({})).toBe(3030);
    expect(wsPort({ [WS_PORT_ENV]: "" })).toBe(3030);
    expect(wsPort({ [WS_PORT_ENV]: "1" })).toBe(1);
    expect(wsPort({ [WS_PORT_ENV]: "65535" })).toBe(65535);
  });

  test.each([...BAD, "65536"])("refuses %p, naming the setting and the range", (raw) => {
    expect(() => wsPort({ [WS_PORT_ENV]: raw })).toThrow(
      `${WS_PORT_ENV} must be a whole number from 1 to 65535, got ${raw}`,
    );
  });
});

describe("checkElegooSettings", () => {
  test("passes the defaults and refuses each bad setting by name", () => {
    expect(() => checkElegooSettings({})).not.toThrow();
    expect(() => checkElegooSettings({ ELEGOO_START_TIMEOUT_MS: "soon" })).toThrow(
      "ELEGOO_START_TIMEOUT_MS",
    );
    expect(() => checkElegooSettings({ [STATUS_TIMEOUT_ENV]: "0" })).toThrow(STATUS_TIMEOUT_ENV);
    expect(() => checkElegooSettings({ [WS_PORT_ENV]: "70000" })).toThrow(WS_PORT_ENV);
  });
});
