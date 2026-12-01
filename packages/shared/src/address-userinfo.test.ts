import { expect, test } from "bun:test";
import { splitUserinfo, withUserinfo } from "./address.js";

test.each([
  ["http://admin:S3cret@10.0.0.7:7125", "http://10.0.0.7:7125", "admin:S3cret"],
  ["u:p@host:7125", "host:7125", "u:p"],
  ["//u:p@host/path", "//host/path", "u:p"],
  ["admin:p@ss@host", "host", "admin:p@ss"],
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
