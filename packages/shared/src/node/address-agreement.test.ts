import { describe, expect, test } from "bun:test";
import { splitUserinfo, urlStillHasUserinfo, withUserinfo } from "../address.js";
import { printerHost } from "./printer-address.js";

const FORMS = [
  "10.0.0.7",
  "10.0.0.7:7125",
  "printer.lan:7125",
  "[fe80::1]:3030",
  "http://10.0.0.7:7125",
  "https://printer.lan/moonraker",
  "ws://10.0.0.7:3030",
  "//10.0.0.7/path",
  "admin:S3cret@10.0.0.7:7125",
  "admin:S3cret@10.0.0.7/path",
  "admin:pa#ss@10.0.0.7",
  "u:p?w@10.0.0.7:7125",
  "a@b@10.0.0.7",
  "u:p@[fe80::1]:3030",
  "//u:p@10.0.0.7/path",
  "http://admin:S3cret@10.0.0.7:7125",
  "https://token@printer.lan",
  "http://10.0.0.7/a@b",
  "http://10.0.0.7:7125?x=@evil.example",
  "http://10.0.0.7#@evil.example",
  "https://t@10.0.0.7?x=@evil.example",
  "http://10.0.0.7\\@evil.example",
  "HTTP://10.0.0.7?x=@evil.example",
  "ws://10.0.0.7:3030#@evil.example",
  "http://10.0.0.7:7125?x=@169.254.169.254",
  "host?x=a@b",
  "printer.lan?x=a@10.0.0.8:7125",
  " http://u:S3cret@10.0.0.7",
  "\thttp://u:S3cret@10.0.0.7",
  "http://\\u:S3cret@10.0.0.7",
  "http:///u:S3cret@10.0.0.7",
  "http:/\\/u:S3cret@10.0.0.7:7125",
  "http:\\\\u:S3cret@10.0.0.7",
  "https:u:S3cret@10.0.0.7",
];

describe("the address check and the stored address agree on the host", () => {
  test.each(FORMS)("%p", (address) => {
    const checked = printerHost(address);
    const { address: stored, userinfo } = splitUserinfo(address);
    expect(printerHost(stored)).toBe(checked);
    expect(printerHost(withUserinfo(stored, userinfo))).toBe(checked);
    expect(stored).not.toContain("S3cret");
    expect(urlStillHasUserinfo(stored)).toBe(false);
  });

  test.each([
    "http://10.0.0.7:7125?x=@evil.example",
    "http://10.0.0.7#@evil.example",
    "https://t@10.0.0.7?x=@evil.example",
    "http://10.0.0.7\\@evil.example",
    "HTTP://10.0.0.7?x=@evil.example",
    "ws://10.0.0.7:3030#@evil.example",
    "http://10.0.0.7:7125?x=@169.254.169.254",
  ])("an @ after the authority never becomes the host (%p)", (address) => {
    expect(printerHost(address)).toBe("10.0.0.7");
    expect(printerHost(splitUserinfo(address).address)).toBe("10.0.0.7");
  });
});

test("a scheme-less address with ? and @ and no / reads one host everywhere", () => {
  const { address, userinfo } = splitUserinfo("host?x=a@b");
  expect({ address, userinfo }).toEqual({ address: "b", userinfo: "host?x=a" });
  expect(printerHost("host?x=a@b")).toBe("b");
  expect(printerHost(withUserinfo(address, userinfo))).toBe("b");
});

test("the backstop sees a user name or password left in a URL", () => {
  expect(urlStillHasUserinfo("http://u:p@10.0.0.7")).toBe(true);
  expect(urlStillHasUserinfo("http://u@10.0.0.7")).toBe(true);
  expect(urlStillHasUserinfo("http://10.0.0.7:7125")).toBe(false);
  expect(urlStillHasUserinfo("u:p@10.0.0.7")).toBe(false);
});
