import { afterEach, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type PrinterTarget, PrintNotStartedError, type StageCtx } from "@conveyor/shared";
import { elegoo } from "./index";
import { afterMs, type ReplyBound, uploadGcode, uploadRefusal } from "./upload";

const REFUSED = {
  code: "111111",
  messages: [{ field: "common_field", message: "write failed" }],
  data: null,
  success: false,
};

let server: ReturnType<typeof Bun.serve> | undefined;
let dir: string | undefined;

afterEach(() => {
  server?.stop(true);
  server = undefined;
  if (dir) rmSync(dir, { recursive: true, force: true });
  dir = undefined;
});

function printer(uploadReply: () => Response) {
  const commands: number[] = [];
  const idle = JSON.stringify({
    Topic: "sdcp/status/mb",
    Data: { Status: { CurrentStatus: [0], PrintInfo: { Status: 0, TaskId: "t0" } } },
  });
  server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    async fetch(req, srv) {
      if (srv.upgrade(req, { data: undefined })) return;
      await req.arrayBuffer();
      return uploadReply();
    },
    websocket: {
      message(ws, raw) {
        const { Data } = JSON.parse(String(raw));
        commands.push(Data.Cmd);
        if (Data.Cmd === 0) return void ws.send(idle);
        const ack = { RequestID: Data.RequestID, Data: { Ack: 0 } };
        ws.send(JSON.stringify({ Topic: "sdcp/response/mb", Data: ack }));
      },
    },
  });
  return { commands, address: `127.0.0.1:${server.port}` };
}

function submit(address: string) {
  dir = mkdtempSync(join(tmpdir(), "conveyor-elegoo-reply-"));
  const path = join(dir, "a.gcode");
  writeFileSync(path, "G28\n");
  const ctx: StageCtx = {
    jobId: "job-reply",
    workDir: dir,
    signal: new AbortController().signal,
    report: () => {},
    log: () => {},
  };
  const target: PrinterTarget = {
    id: "p",
    transportId: "elegoo",
    address,
    secrets: { mainboardId: "mb" },
  };
  return elegoo.submit({ path, format: "gcode" }, target, ctx).then(
    (handle) => ({ handle: handle.ref }),
    (error: unknown) => ({
      notStarted: error instanceof PrintNotStartedError,
      message: error instanceof Error ? error.message : String(error),
    }),
  );
}

test("an upload the printer refuses in a 200 reply stops the job before START_PRINT", async () => {
  const { commands, address } = printer(() => Response.json(REFUSED));
  expect(await submit(address)).toEqual({
    notStarted: true,
    message: "[transport] elegoo upload refused by the printer (code 111111): write failed",
  });
  expect(commands).toEqual([0]);
});

test("an upload the printer accepts goes on to START_PRINT", async () => {
  const accepted = { code: "000000", messages: null, data: null, success: true };
  const { commands, address } = printer(() => Response.json(accepted));
  expect(await submit(address)).toEqual({ handle: "conveyor-job-reply.gcode" });
  expect(commands).toEqual([0, 0, 128]);
});

test("the reply is read for a refusal only when it says so", () => {
  expect(uploadRefusal(undefined)).toBeUndefined();
  expect(uploadRefusal("ok")).toBeUndefined();
  expect(uploadRefusal({ success: true, code: 0 })).toBeUndefined();
  expect(uploadRefusal({ success: false })).toBe("elegoo upload refused by the printer");
  expect(
    uploadRefusal({ code: "100001", messages: [{ message: "a" }, {}, { message: "b" }] }),
  ).toBe("elegoo upload refused by the printer (code 100001): a; b");
});

test("success decides when present; the code is read only when success is missing", () => {
  for (const code of ["OK", 200, "SUCCESS", "000000"])
    expect(uploadRefusal({ success: true, code })).toBeUndefined();
  expect(uploadRefusal({ success: false, code: "000000" })).toBe(
    "elegoo upload refused by the printer (code 000000)",
  );
  expect(uploadRefusal({ code: "000000" })).toBeUndefined();
  expect(uploadRefusal({ code: "OK" })).toBe("elegoo upload refused by the printer (code OK)");
});

test("a 2xx reply whose body stalls is given up on after the reply bound, not the upload timeout", async () => {
  let stalledSent = () => {};
  const sent = new Promise<void>((resolve) => {
    stalledSent = resolve;
  });
  const stalled = () =>
    new Response(
      new ReadableStream({
        start: (body) => {
          body.enqueue(new TextEncoder().encode('{"success":'));
          stalledSent();
        },
      }),
    );
  const { address } = printer(stalled);
  dir = mkdtempSync(join(tmpdir(), "conveyor-elegoo-reply-"));
  const path = join(dir, "a.gcode");
  writeFileSync(path, "G28\n");
  const ctx: StageCtx = {
    jobId: "job-stall",
    workDir: dir,
    signal: new AbortController().signal,
    report: () => {},
    log: () => {},
  };
  let giveUp = () => {};
  let boundArmed = () => {};
  const armed = new Promise<void>((resolve) => {
    boundArmed = resolve;
  });
  const bound: ReplyBound = (run) => {
    giveUp = run;
    boundArmed();
    return () => {};
  };
  const outcome = uploadGcode(address, path, "a.gcode", ctx, bound).then(
    () => "accepted",
    (e: unknown) => `threw: ${e instanceof Error ? e.message : String(e)}`,
  );
  await Promise.all([sent, armed]);
  giveUp();
  expect(await outcome).toBe("accepted");
});

test("the default reply bound gives up after its time and can be called off", async () => {
  let gaveUp = 0;
  afterMs(0)(() => gaveUp++);
  afterMs(0)(() => gaveUp++)();
  await new Promise((resolve) => setTimeout(resolve, 1));
  expect(gaveUp).toBe(1);
});
