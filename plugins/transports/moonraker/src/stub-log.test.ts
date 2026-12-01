import { expect, test } from "bun:test";

test("the stub log hides the password in the address", async () => {
  const previous = process.env.CONVEYOR_ENGINE_STUB;
  process.env.CONVEYOR_ENGINE_STUB = "1";
  try {
    const { moonraker: plugin } = await import(`./index.ts?stub-${Date.now()}`);
    const lines: string[] = [];
    const ctx = {
      jobId: "j1",
      log: (line: string) => lines.push(line),
      signal: new AbortController().signal,
    };
    const target = {
      id: "p",
      transportId: "moonraker",
      address: "u:S3cretPw@10.0.0.8",
      secrets: {},
    };
    await plugin.submit({ path: "/tmp/a.gcode" }, target, ctx);
    expect(lines.join("\n")).toContain("***@10.0.0.8");
    expect(lines.join("\n")).not.toContain("S3cretPw");
  } finally {
    if (previous === undefined) delete process.env.CONVEYOR_ENGINE_STUB;
    else process.env.CONVEYOR_ENGINE_STUB = previous;
  }
});
