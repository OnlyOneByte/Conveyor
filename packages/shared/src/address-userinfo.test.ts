import { expect, test } from "bun:test";
import { splitUserinfo, withUserinfo } from "./address.js";

test.each([
  ["http://admin:S3cret@10.0.0.7:7125", "http://10.0.0.7:7125", "admin:S3cret"],
  ["u:p@host:7125", "host:7125", "u:p"],
  ["//u:p@host/path", "//host/path", "u:p"],
  ["u:p@[fe80::1]:3030", "[fe80::1]:3030", "u:p"],
  ["https://token@host", "https://host", "token"],
])("splits %p into its address and userinfo, and joins them back", (full, address, userinfo) => {
  expect(splitUserinfo(full)).toEqual({ address, userinfo });
  expect(withUserinfo(address, userinfo)).toBe(full);
});

test.each(["host:7125", "http://host/a@b", "[fe80::1]:3030", "10.0.0.7"])(
  "leaves %p, which has no userinfo, as it is",
  (address) => {
    expect(splitUserinfo(address)).toEqual({ address });
    expect(withUserinfo(address, undefined)).toBe(address);
  },
);

test("drops an empty userinfo", () => {
  expect(splitUserinfo("@host")).toEqual({ address: "host" });
});

test("splits a password holding @ at the last @ of the authority", () => {
  expect(splitUserinfo("admin:p@ss@host")).toEqual({ address: "host", userinfo: "admin:p@ss" });
});

test.each([
  ["x@evil.example/", "http://x%40evil.example%2F@10.0.0.7:7125"],
  ["a:b?c", "http://a:b%3Fc@10.0.0.7:7125"],
  ["a#b", "http://a%23b@10.0.0.7:7125"],
  ["admin:p@ss", "http://admin:p%40ss@10.0.0.7:7125"],
])("percent-encodes the delimiters in %p, so the host stays the saved one", (userinfo, joined) => {
  const address = withUserinfo("http://10.0.0.7:7125", userinfo);
  expect(address).toBe(joined);
  expect(new URL(address).hostname).toBe("10.0.0.7");
  expect(splitUserinfo(address).address).toBe("http://10.0.0.7:7125");
});
